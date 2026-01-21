from __future__ import annotations

import hashlib
import re
import uuid
from datetime import datetime, timezone, timedelta
from statistics import mean
from typing import Optional, Tuple, List, Dict, Any

import gpxpy
from fastapi import FastAPI, UploadFile, File, HTTPException, Depends, Query
from fastapi.middleware.cors import CORSMiddleware
from fitparse import FitFile
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from lxml import etree

from app.db import Base, engine, get_db
from app.models import Activity

app = FastAPI(title="CoachDev Sport API")

# CORS pour Vite
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:5174",
        "http://127.0.0.1:5174",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

Base.metadata.create_all(bind=engine)


# ----------------------------
# Helpers
# ----------------------------

def _naive_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is not None:
        return dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


def _work_kj(duration_s: Optional[int], avg_power: Optional[int]) -> Optional[float]:
    if duration_s is None or avg_power is None:
        return None
    return (avg_power * duration_s) / 1000.0


def _pct(a: float, b: float) -> Optional[float]:
    if b == 0:
        return None
    return (a - b) / b * 100.0


def _avg_int(values) -> Optional[int]:
    vals = [v for v in values if v is not None]
    return int(round(sum(vals) / len(vals))) if vals else None


def _avg_float(values) -> Optional[float]:
    vals = [v for v in values if v is not None]
    return float(sum(vals) / len(vals)) if vals else None


def pick(seed: str, options: List[str]) -> str:
    """Choix déterministe (stable) basé sur une seed (id activité)."""
    if not options:
        return ""
    h = int(hashlib.sha256(seed.encode("utf-8")).hexdigest(), 16)
    return options[h % len(options)]


def _clean_filename_title(name: str) -> str:
    base = re.sub(r"\.(fit|gpx|tcx)$", "", name, flags=re.IGNORECASE)
    base = base.replace("_", " ").strip()
    base = re.sub(r"\s+", " ", base)
    # petites “corrections” Zwift courantes
    base = base.replace("Zwift ", "")
    base = base.replace(" on ", " • ")
    # coupe si trop long
    return base if len(base) <= 52 else (base[:49].rstrip() + "…")


def activity_title(a: Activity) -> str:
    # Si déjà stocké en DB
    if getattr(a, "title", None):
        return a.title

    # fallback : filename
    if a.source_file_name:
        return _clean_filename_title(a.source_file_name)

    # fallback : distance/durée
    if a.distance_m is not None and a.distance_m >= 40000:
        return "Longue sortie d’endurance"
    return "Sortie d’entraînement"


def serialize_activity(a: Activity) -> Dict[str, Any]:
    return {
        "id": a.id,
        "title": activity_title(a),
        "source_type": a.source_type,
        "source_file_name": a.source_file_name,
        "imported_at_utc": a.imported_at_utc.replace(tzinfo=timezone.utc).isoformat() if a.imported_at_utc else None,
        "start_time_utc": a.start_time_utc.replace(tzinfo=timezone.utc).isoformat() if a.start_time_utc else None,
        "duration_s": a.duration_s,
        "distance_m": a.distance_m,
        "avg_hr": a.avg_hr,
        "max_hr": a.max_hr,
        "avg_power": a.avg_power,
        "avg_cadence": a.avg_cadence,
    }


# ----------------------------
# Parsers
# ----------------------------

def parse_fit_bytes(
    raw: bytes,
) -> Tuple[Optional[datetime], Optional[int], Optional[float], Optional[int], Optional[int], Optional[int], Optional[int]]:
    fit = FitFile(raw)

    start: Optional[datetime] = None
    last: Optional[datetime] = None
    dist_m: Optional[float] = None

    hr: List[int] = []
    pwr: List[int] = []
    cad: List[int] = []

    for msg in fit.get_messages("record"):
        d = {f.name: f.value for f in msg.fields}

        ts = d.get("timestamp")
        if isinstance(ts, datetime):
            if start is None:
                start = ts
            last = ts

        td = d.get("distance")
        if isinstance(td, (int, float)):
            dist_m = float(td)

        v = d.get("heart_rate")
        if isinstance(v, (int, float)):
            hr.append(int(v))

        v = d.get("power")
        if isinstance(v, (int, float)):
            pwr.append(int(v))

        v = d.get("cadence")
        if isinstance(v, (int, float)):
            cad.append(int(v))

    if dist_m is None:
        for msg in fit.get_messages("session"):
            d = {f.name: f.value for f in msg.fields}
            td = d.get("total_distance")
            if isinstance(td, (int, float)):
                dist_m = float(td)
                break

    duration_s = int((last - start).total_seconds()) if (start and last) else None
    avg_hr = int(mean(hr)) if hr else None
    max_hr = int(max(hr)) if hr else None
    avg_power = int(mean(pwr)) if pwr else None
    avg_cadence = int(mean(cad)) if cad else None

    return _naive_utc(start), duration_s, dist_m, avg_hr, max_hr, avg_power, avg_cadence


def parse_gpx_bytes(raw: bytes) -> Tuple[Optional[datetime], Optional[int], Optional[float], Optional[int], Optional[int], Optional[int]]:
    gpx = gpxpy.parse(raw.decode("utf-8", errors="ignore"))

    pts = []
    for trk in gpx.tracks:
        for seg in trk.segments:
            pts.extend(seg.points)

    if not pts:
        return None, None, None, None, None, None

    start = pts[0].time if isinstance(pts[0].time, datetime) else None
    last = pts[-1].time if isinstance(pts[-1].time, datetime) else None

    dist_m = None
    try:
        dist_m = float(gpx.length_3d())
    except Exception:
        pass

    duration_s = int((last - start).total_seconds()) if (start and last) else None
    return _naive_utc(start), duration_s, dist_m, None, None, None


def parse_tcx_bytes(raw: bytes) -> Tuple[Optional[datetime], Optional[int], Optional[float], Optional[int], Optional[int], Optional[int]]:
    root = etree.fromstring(raw)
    ns = {
        "tcx": "http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2",
        "ae": "http://www.garmin.com/xmlschemas/ActivityExtension/v2",
    }

    times = root.xpath("//tcx:Trackpoint/tcx:Time/text()", namespaces=ns)
    dist = root.xpath("//tcx:Trackpoint/tcx:DistanceMeters/text()", namespaces=ns)
    hrs = root.xpath("//tcx:Trackpoint/tcx:HeartRateBpm/tcx:Value/text()", namespaces=ns)
    pwr = root.xpath("//tcx:Trackpoint/tcx:Extensions//ae:Watts/text()", namespaces=ns)

    def parse_time(s: str) -> Optional[datetime]:
        try:
            return datetime.fromisoformat(s.replace("Z", "+00:00"))
        except Exception:
            return None

    start = parse_time(times[0]) if times else None
    last = parse_time(times[-1]) if times else None

    dist_m = None
    if dist:
        try:
            dist_m = float(dist[-1])
        except Exception:
            pass

    hr_vals: List[int] = []
    for x in hrs:
        try:
            hr_vals.append(int(float(x)))
        except Exception:
            pass

    pwr_vals: List[int] = []
    for x in pwr:
        try:
            pwr_vals.append(int(float(x)))
        except Exception:
            pass

    duration_s = int((last - start).total_seconds()) if (start and last) else None
    avg_hr = int(mean(hr_vals)) if hr_vals else None
    max_hr = int(max(hr_vals)) if hr_vals else None
    avg_power = int(mean(pwr_vals)) if pwr_vals else None

    return _naive_utc(start), duration_s, dist_m, avg_hr, max_hr, avg_power


# ----------------------------
# Routes
# ----------------------------

@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/activities")
def list_activities(db: Session = Depends(get_db)):
    rows = db.query(Activity).order_by(Activity.start_time_utc.desc().nullslast(), Activity.imported_at_utc.desc()).all()
    return [serialize_activity(a) for a in rows]


@app.get("/activities/{activity_id}")
def get_activity(activity_id: str, db: Session = Depends(get_db)):
    a = db.query(Activity).filter(Activity.id == activity_id).first()
    if not a:
        raise HTTPException(status_code=404, detail="Activity not found")
    return serialize_activity(a)


@app.post("/import")
async def import_activity(file: UploadFile = File(...), db: Session = Depends(get_db)):
    filename = file.filename or "activity"
    ext = filename.lower().split(".")[-1] if "." in filename else ""

    if ext not in ("fit", "gpx", "tcx"):
        raise HTTPException(status_code=400, detail="Only FIT/GPX/TCX supported")

    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Empty file")

    file_hash = hashlib.sha256(raw).hexdigest()

    existing = db.query(Activity).filter(Activity.source_file_hash == file_hash).first()
    if existing:
        return {"status": "duplicate", "activity_id": existing.id}

    try:
        if ext == "fit":
            start_time_utc, duration_s, distance_m, avg_hr, max_hr, avg_power, avg_cadence = parse_fit_bytes(raw)
        elif ext == "gpx":
            start_time_utc, duration_s, distance_m, avg_hr, max_hr, avg_power = parse_gpx_bytes(raw)
            avg_cadence = None
        else:
            start_time_utc, duration_s, distance_m, avg_hr, max_hr, avg_power = parse_tcx_bytes(raw)
            avg_cadence = None
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Parse error: {e}")

    a = Activity(
        id=str(uuid.uuid4()),
        title=_clean_filename_title(filename),
        source_type=ext,
        source_file_name=filename,
        source_file_hash=file_hash,
        imported_at_utc=datetime.now(timezone.utc).replace(tzinfo=None),
        start_time_utc=start_time_utc,
        duration_s=duration_s,
        distance_m=distance_m,
        avg_hr=avg_hr,
        max_hr=max_hr,
        avg_power=avg_power,
        avg_cadence=avg_cadence,
    )

    db.add(a)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        return {"status": "duplicate", "activity_id": a.id}

    return {"status": "ok", "activity_id": a.id}


@app.get("/analytics/story")
def analytics_story(
    db: Session = Depends(get_db),
    activity_id: Optional[str] = Query(default=None),
):
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    d30 = now - timedelta(days=30)

    rows30 = db.query(Activity).filter(Activity.imported_at_utc >= d30).all()

    # Si rien
    if not rows30:
        return {
            "headline": "Importe ta première activité",
            "lede": "Ajoute un fichier FIT/GPX/TCX pour générer une analyse automatique.",
            "bullets": [],
            "coach_note": "",
            "debug": {"similar_n": 0},
        }

    # activité sélectionnée ou dernière par défaut
    selected: Optional[Activity] = None
    if activity_id:
        selected = db.query(Activity).filter(Activity.id == activity_id).first()
    if not selected:
        selected = db.query(Activity).order_by(Activity.start_time_utc.desc().nullslast(), Activity.imported_at_utc.desc()).first()

    if not selected:
        return {}

    # Baselines 30j (sur rows30)
    base_power = _avg_int([a.avg_power for a in rows30])
    base_hr = _avg_int([a.avg_hr for a in rows30])
    base_cad = _avg_int([a.avg_cadence for a in rows30])

    sel_work = _work_kj(selected.duration_s, selected.avg_power)
    base_work = _avg_float([_work_kj(a.duration_s, a.avg_power) for a in rows30])

    dp = _pct(float(selected.avg_power), float(base_power)) if (selected.avg_power is not None and base_power is not None) else None
    dhr = _pct(float(selected.avg_hr), float(base_hr)) if (selected.avg_hr is not None and base_hr is not None) else None

    # Sorties similaires : durée ±15min sinon distance ±20%
    similar: List[Activity] = []
    if selected.duration_s is not None:
        lo = selected.duration_s - 15 * 60
        hi = selected.duration_s + 15 * 60
        similar = [a for a in rows30 if a.id != selected.id and a.duration_s is not None and lo <= a.duration_s <= hi]

    if len(similar) < 3 and selected.distance_m is not None:
        lo = selected.distance_m * 0.8
        hi = selected.distance_m * 1.2
        similar = [a for a in rows30 if a.id != selected.id and a.distance_m is not None and lo <= a.distance_m <= hi]

    sim_power = _avg_int([a.avg_power for a in similar])
    sim_hr = _avg_int([a.avg_hr for a in similar])
    sim_cad = _avg_int([a.avg_cadence for a in similar])
    sim_n = len(similar)

    dp_sim = _pct(float(selected.avg_power), float(sim_power)) if (selected.avg_power is not None and sim_power is not None) else None
    dhr_sim = _pct(float(selected.avg_hr), float(sim_hr)) if (selected.avg_hr is not None and sim_hr is not None) else None

    # Intensity label
    intensity = "unknown"
    if dp is not None:
        if dp >= 10:
            intensity = "hard"
        elif dp <= -8:
            intensity = "easy"
        else:
            intensity = "steady"
    elif dhr is not None:
        if dhr >= 6:
            intensity = "hard"
        elif dhr <= -6:
            intensity = "easy"
        else:
            intensity = "steady"

    long_ride = (selected.duration_s is not None and selected.duration_s >= 90 * 60) or (
        selected.distance_m is not None and selected.distance_m >= 40000
    )

    # HEADLINE
    seed = selected.id
    if long_ride and intensity != "hard":
        headline = pick(seed, [
            "Longue sortie d’endurance",
            "Belle sortie longue, bien maîtrisée",
            "Sortie longue : base solide",
        ])
    elif intensity == "hard":
        headline = pick(seed, [
            "Sortie intense, belle séance",
            "Séance costaud, tu as poussé",
            "Gros effort aujourd’hui",
        ])
    elif intensity == "easy":
        headline = pick(seed, [
            "Sortie facile, bonne récup",
            "Séance légère, parfait pour récupérer",
            "Sortie tranquille, top pour la base",
        ])
    else:
        headline = pick(seed, [
            "Sortie solide et régulière",
            "Séance bien gérée du début à la fin",
            "Bon entraînement, régulier",
        ])

    # LEDE
    if sim_n >= 3 and selected.avg_power is not None and dp_sim is not None:
        lede = pick(seed, [
            f"Tu as tenu {selected.avg_power} W de moyenne, soit {dp_sim:+.0f}% vs tes sorties similaires.",
            f"À sorties comparables, tu es à {dp_sim:+.0f}% en puissance moyenne ({selected.avg_power} W).",
        ])
    elif selected.avg_power is not None and dp is not None:
        lede = pick(seed, [
            f"Puissance moyenne {selected.avg_power} W : {dp:+.0f}% vs ton niveau 30 jours.",
            f"{selected.avg_power} W de moyenne, {dp:+.0f}% par rapport à ta moyenne récente.",
        ])
    elif sim_n >= 3 and selected.avg_hr is not None and dhr_sim is not None:
        lede = pick(seed, [
            f"FC moyenne {selected.avg_hr} bpm : {dhr_sim:+.0f}% vs tes sorties similaires.",
            f"À effort comparable, ta FC est {dhr_sim:+.0f}% (moy {selected.avg_hr} bpm).",
        ])
    elif selected.avg_hr is not None and dhr is not None:
        lede = pick(seed, [
            f"FC moyenne {selected.avg_hr} bpm : {dhr:+.0f}% vs ton habituel 30 jours.",
            f"Fréquence cardiaque moyenne {selected.avg_hr} bpm, {dhr:+.0f}% vs ta moyenne récente.",
        ])
    else:
        lede = pick(seed, [
            "Résumé basé sur l’activité sélectionnée.",
            "Voici ce que je retiens de cette séance.",
        ])

    # BULLETS
    bullets: List[str] = []
    if selected.distance_m is not None:
        bullets.append(f"{(selected.distance_m/1000):.2f} km parcourus")
    if selected.duration_s is not None:
        bullets.append(f"{round(selected.duration_s/60)} min de durée")
    if sel_work is not None:
        bullets.append(f"{sel_work:.0f} kJ de travail estimé")
    if selected.avg_hr is not None:
        bullets.append(f"FC moy {selected.avg_hr} bpm (max {selected.max_hr or '—'})")
    if selected.avg_cadence is not None:
        bullets.append(f"Cadence moy {selected.avg_cadence} rpm")
    if selected.avg_power is not None:
        bullets.append(f"Puissance moy {selected.avg_power} W")

    # COACH NOTE
    coach_note = pick(seed, [
        "Conseil : garde ce rythme, la régularité fait la différence.",
        "Conseil : bien géré — continue comme ça et augmente progressivement.",
        "Conseil : continue régulier, tu construis une bonne base.",
    ])

    if base_work is not None and sel_work is not None:
        if sel_work > base_work * 1.25:
            coach_note = pick(seed, [
                "Conseil : demain, privilégie récup (très facile) ou repos si jambes lourdes.",
                "Conseil : grosse charge aujourd’hui — récup demain pour bien assimiler.",
            ])
        elif sel_work < base_work * 0.8:
            coach_note = pick(seed, [
                "Conseil : séance légère — idéal pour enchaîner avec une endurance facile.",
                "Conseil : tu peux remettre un peu de rythme à la prochaine séance, sans te cramer.",
            ])

    return {
        "headline": headline,
        "lede": lede,
        "bullets": bullets[:5],
        "coach_note": coach_note,
        "debug": {
            "activity_id": selected.id,
            "base_power_30d": base_power,
            "base_hr_30d": base_hr,
            "base_cad_30d": base_cad,
            "base_work_kj_30d": round(base_work, 1) if base_work is not None else None,
            "similar_n": sim_n,
            "similar_power": sim_power,
            "similar_hr": sim_hr,
            "similar_cad": sim_cad,
        },
    }
