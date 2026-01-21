import { useEffect, useMemo, useState } from "react";
import { Routes, Route, Link, useParams, useNavigate } from "react-router-dom";
import { health, listActivities, importActivity, getStory, getActivity } from "./api/client";

type Activity = {
  id: string;
  title?: string | null;
  source_type: string;
  source_file_name: string;
  imported_at_utc?: string | null;
  start_time_utc?: string | null;
  duration_s?: number | null;
  distance_m?: number | null;
  avg_hr?: number | null;
  max_hr?: number | null;
  avg_power?: number | null;
  avg_cadence?: number | null;
};

type Story = {
  headline: string;
  lede: string;
  bullets: string[];
  coach_note: string;
  debug?: any;
};

const UI = {
  bg: "#0b0c0f",
  card: "rgba(255,255,255,0.06)",
  card2: "rgba(255,255,255,0.045)",
  border: "rgba(255,255,255,0.10)",
  text: "rgba(255,255,255,0.92)",
  sub: "rgba(255,255,255,0.70)",
  muted: "rgba(255,255,255,0.50)",
  accent: "#FC4C02", // Strava-ish
  good: "#3ddc97",
  bad: "#ff5470",
};

function Card(props: { children: any; style?: React.CSSProperties }) {
  return (
    <div
      style={{
        background: UI.card,
        border: `1px solid ${UI.border}`,
        borderRadius: 18,
        padding: 14,
        boxShadow: "0 18px 50px rgba(0,0,0,0.35)",
        ...props.style,
      }}
    >
      {props.children}
    </div>
  );
}

function Badge(props: { children: any; variant?: "neutral" | "accent" | "soft" }) {
  const v = props.variant ?? "soft";
  const style: React.CSSProperties =
    v === "accent"
      ? { background: UI.accent, color: "white" }
      : v === "neutral"
      ? { background: "rgba(255,255,255,0.10)", color: UI.text }
      : { background: "rgba(252,76,2,0.14)", color: "rgba(255,255,255,0.95)", border: `1px solid rgba(252,76,2,0.25)` };

  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 8,
        fontSize: 12,
        fontWeight: 900,
        padding: "6px 10px",
        borderRadius: 999,
        ...style,
      }}
    >
      {props.children}
    </span>
  );
}

function fmtDate(s?: string | null) {
  if (!s) return "—";
  try {
    return new Date(s).toLocaleString();
  } catch {
    return s;
  }
}

function km(m?: number | null) {
  if (m == null) return "—";
  return (m / 1000).toFixed(2);
}

function min(s?: number | null) {
  if (s == null) return "—";
  return Math.round(s / 60).toString();
}

function Metric(props: { label: string; value: string; sub?: string }) {
  return (
    <div style={{ padding: 12, borderRadius: 14, background: UI.card2, border: `1px solid rgba(255,255,255,0.08)` }}>
      <div style={{ fontSize: 12, fontWeight: 900, color: UI.muted }}>{props.label}</div>
      <div style={{ fontSize: 18, fontWeight: 1000, color: UI.text, marginTop: 4 }}>{props.value}</div>
      {props.sub && <div style={{ fontSize: 12, color: UI.sub, marginTop: 2 }}>{props.sub}</div>}
    </div>
  );
}

/**
 * Mini chart SVG (sans lib) : barres
 * - values: série
 * - highlightIndex: met en avant une barre (activité sélectionnée)
 */
function MiniBars(props: {
  values: number[];
  width?: number;
  height?: number;
  highlightIndex?: number;
  color?: string;
}) {
  const w = props.width ?? 460;
  const h = props.height ?? 90;
  const pad = 8;
  const vals = props.values.length ? props.values : [0];
  const maxV = Math.max(...vals, 1);
  const n = vals.length;
  const gap = 4;
  const barW = Math.max(3, Math.floor((w - pad * 2 - gap * (n - 1)) / n));

  return (
    <svg width={w} height={h} style={{ display: "block" }}>
      <rect x="0" y="0" width={w} height={h} rx="14" fill="rgba(255,255,255,0.04)" stroke="rgba(255,255,255,0.10)" />
      {vals.map((v, i) => {
        const bh = Math.max(2, Math.round(((h - pad * 2) * v) / maxV));
        const x = pad + i * (barW + gap);
        const y = h - pad - bh;
        const isHi = props.highlightIndex != null && i === props.highlightIndex;
        return (
          <rect
            key={i}
            x={x}
            y={y}
            width={barW}
            height={bh}
            rx="6"
            fill={isHi ? UI.accent : props.color ?? "rgba(255,255,255,0.55)"}
            opacity={isHi ? 1 : 0.75}
          />
        );
      })}
    </svg>
  );
}

function StoryCard({ story, title }: { story: Story | null; title?: string }) {
  if (!story) return null;

  return (
    <Card>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <div>
          <div style={{ fontSize: 12, fontWeight: 1000, color: UI.muted, letterSpacing: 0.3 }}>
            ATHLETE INTELLIGENCE
          </div>
          <div style={{ fontSize: 20, fontWeight: 1000, marginTop: 6, color: UI.text }}>{story.headline}</div>
          {title && <div style={{ marginTop: 6, color: UI.sub, fontSize: 13, fontWeight: 800 }}>{title}</div>}
        </div>
        <Badge variant="soft">Strava-like</Badge>
      </div>

      <div style={{ marginTop: 10, color: UI.sub, fontSize: 15, lineHeight: 1.35 }}>{story.lede}</div>

      {Array.isArray(story.bullets) && story.bullets.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <div style={{ display: "grid", gap: 8 }}>
            {story.bullets.slice(0, 5).map((b, i) => (
              <div
                key={i}
                style={{
                  padding: "10px 12px",
                  borderRadius: 14,
                  border: "1px solid rgba(255,255,255,0.08)",
                  background: "rgba(255,255,255,0.035)",
                  color: UI.text,
                  fontWeight: 850,
                  fontSize: 13,
                }}
              >
                {b}
              </div>
            ))}
          </div>
        </div>
      )}

      {story.coach_note && (
        <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid rgba(255,255,255,0.10)" }}>
          <div style={{ color: UI.text, fontWeight: 950 }}>{story.coach_note}</div>
        </div>
      )}
    </Card>
  );
}

function Home() {
  const nav = useNavigate();
  const [apiStatus, setApiStatus] = useState<string>("…");
  const [activities, setActivities] = useState<Activity[]>([]);
  const [story, setStory] = useState<Story | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>("");

  async function refresh() {
    const acts = await listActivities();
    setActivities(acts);

    // Home => story sur la dernière activité (par défaut côté backend)
    const s = await getStory(null);
    setStory(s);
  }

  useEffect(() => {
    (async () => {
      try {
        await health();
        setApiStatus("OK ✅");
        await refresh();
      } catch {
        setApiStatus("KO ❌ (backend non joignable)");
      }
    })();
  }, []);

  const sorted = useMemo(() => {
    return [...activities].sort((a, b) => {
      const da = a.start_time_utc ? new Date(a.start_time_utc).getTime() : 0;
      const db = b.start_time_utc ? new Date(b.start_time_utc).getTime() : 0;
      return db - da; // récent -> ancien
    });
  }, [activities]);

  // Mini chart sur distance des 8 dernières (km)
  const chartValues = useMemo(() => {
    return sorted.slice(0, 8).reverse().map((a) => (a.distance_m != null ? a.distance_m / 1000 : 0));
  }, [sorted]);

  async function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;

    setBusy(true);
    setMsg("");

    try {
      const res = await importActivity(f);

      if (res?.status === "duplicate") {
        setMsg("Activité déjà importée ✅");
        // Optionnel : naviguer vers l’activité déjà existante
        if (res?.activity_id) nav(`/activity/${res.activity_id}`);
      } else {
        setMsg("Import réussi ✅");
        // navigue vers l’activité importée
        if (res?.activity_id) nav(`/activity/${res.activity_id}`);
      }

      await refresh();
    } catch (err: any) {
      setMsg(err?.message ?? String(err));
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  }

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <Card style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <div>
          <div style={{ fontSize: 20, fontWeight: 1100, color: UI.text, letterSpacing: -0.2 }}>Mes activités</div>
          <div style={{ marginTop: 4, color: UI.sub, fontSize: 13, fontWeight: 800 }}>Statut API : {apiStatus}</div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 10,
              padding: "10px 12px",
              background: UI.accent,
              color: "white",
              borderRadius: 14,
              cursor: "pointer",
              fontWeight: 1000,
              boxShadow: "0 16px 35px rgba(252,76,2,0.25)",
            }}
          >
            {busy ? "Import…" : "Importer"}
            <input type="file" accept=".fit,.gpx,.tcx" onChange={onPickFile} style={{ display: "none" }} />
          </label>

          {msg && (
            <div style={{ color: msg.includes("réussi") || msg.includes("déjà") ? UI.good : UI.bad, fontWeight: 900 }}>
              {msg}
            </div>
          )}
        </div>
      </Card>

      <StoryCard story={story} title={sorted[0]?.title ?? "Dernière activité"} />

      <Card>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <div>
            <div style={{ fontWeight: 1000, color: UI.text, fontSize: 15 }}>Tendance distance (8 dernières)</div>
            <div style={{ color: UI.muted, fontWeight: 800, fontSize: 12, marginTop: 4 }}>Mini graphique SVG (sans lib)</div>
          </div>
          <Badge variant="neutral">{activities.length} activités</Badge>
        </div>

        <div style={{ marginTop: 10, overflowX: "auto" }}>
          <MiniBars values={chartValues} width={740} height={96} color={"rgba(255,255,255,0.55)"} />
        </div>
      </Card>

      <Card>
        <div style={{ fontWeight: 1000, color: UI.text, fontSize: 15, marginBottom: 10 }}>Liste</div>

        {sorted.length === 0 ? (
          <div style={{ color: UI.sub, fontWeight: 850 }}>Aucune activité importée pour le moment.</div>
        ) : (
          <div style={{ display: "grid", gap: 10 }}>
            {sorted.map((a, idx) => (
              <div
                key={a.id}
                style={{
                  padding: 12,
                  borderRadius: 16,
                  background: "rgba(255,255,255,0.03)",
                  border: "1px solid rgba(255,255,255,0.08)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                  <Link
                    to={`/activity/${a.id}`}
                    style={{ color: UI.text, textDecoration: "none", fontWeight: 1100, fontSize: 14 }}
                  >
                    {a.title ?? "Sortie sans titre"}
                  </Link>

                  {idx === 0 && <Badge variant="accent">Dernière</Badge>}
                </div>

                <div style={{ marginTop: 6, color: UI.muted, fontWeight: 850, fontSize: 12 }}>
                  {fmtDate(a.start_time_utc)} • {String(a.source_type).toUpperCase()}
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0,1fr))", gap: 8, marginTop: 10 }}>
                  <Metric label="Durée" value={`${min(a.duration_s)} min`} />
                  <Metric label="Distance" value={`${km(a.distance_m)} km`} />
                  <Metric label="FC" value={`${a.avg_hr ?? "—"}`} sub={a.max_hr != null ? `max ${a.max_hr}` : undefined} />
                  <Metric label="Puissance" value={`${a.avg_power ?? "—"}`} sub="W" />
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

function ActivityDetail() {
  const { id } = useParams();
  const [a, setA] = useState<Activity | null>(null);
  const [story, setStory] = useState<Story | null>(null);
  const [all, setAll] = useState<Activity[]>([]);
  const [err, setErr] = useState<string>("");

  useEffect(() => {
    (async () => {
      try {
        setErr("");
        if (!id) return;

        const [act, acts, s] = await Promise.all([getActivity(id), listActivities(), getStory(id)]);
        setA(act);
        setAll(acts);
        setStory(s);
      } catch (e: any) {
        setErr(e?.message ?? String(e));
      }
    })();
  }, [id]);

  const sorted = useMemo(() => {
    return [...all].sort((x, y) => {
      const dx = x.start_time_utc ? new Date(x.start_time_utc).getTime() : 0;
      const dy = y.start_time_utc ? new Date(y.start_time_utc).getTime() : 0;
      return dy - dx;
    });
  }, [all]);

  const last8 = useMemo(() => sorted.slice(0, 8).reverse(), [sorted]);

  // Graph du détail: puissance si dispo sinon FC sinon distance
  const chart = useMemo(() => {
    const hasPower = last8.some((x) => x.avg_power != null);
    const hasHr = last8.some((x) => x.avg_hr != null);

    const key: "power" | "hr" | "dist" = hasPower ? "power" : hasHr ? "hr" : "dist";

    const values = last8.map((x) => {
      if (key === "power") return x.avg_power ?? 0;
      if (key === "hr") return x.avg_hr ?? 0;
      return x.distance_m != null ? x.distance_m / 1000 : 0;
    });

    const unit = key === "power" ? "W" : key === "hr" ? "bpm" : "km";
    const label = key === "power" ? "Puissance moyenne" : key === "hr" ? "FC moyenne" : "Distance";
    return { values, unit, label, key };
  }, [last8]);

  const highlightIndex = useMemo(() => {
    if (!a) return undefined;
    const idx = last8.findIndex((x) => x.id === a.id);
    return idx >= 0 ? idx : undefined;
  }, [last8, a]);

  if (err) return <div style={{ color: UI.bad, fontWeight: 900 }}>Erreur : {err}</div>;
  if (!a) return <div style={{ color: UI.sub, fontWeight: 900 }}>Chargement…</div>;

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <Card>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
          <div>
            <div style={{ fontSize: 18, fontWeight: 1100, color: UI.text }}>{a.title ?? "Détail activité"}</div>
            <div style={{ color: UI.muted, fontWeight: 850, fontSize: 12, marginTop: 6 }}>
              {fmtDate(a.start_time_utc)} • {String(a.source_type).toUpperCase()}
            </div>
          </div>

          <Link to="/" style={{ textDecoration: "none" }}>
            <Badge variant="neutral">← Retour</Badge>
          </Link>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0,1fr))", gap: 10, marginTop: 12 }}>
          <Metric label="Durée" value={`${min(a.duration_s)} min`} />
          <Metric label="Distance" value={`${km(a.distance_m)} km`} />
          <Metric label="FC" value={`${a.avg_hr ?? "—"}`} sub={a.max_hr != null ? `max ${a.max_hr}` : undefined} />
          <Metric label="Puissance" value={`${a.avg_power ?? "—"}`} sub="W" />
        </div>
      </Card>

      <StoryCard story={story} title={a.title ?? ""} />

      <Card>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <div>
            <div style={{ fontWeight: 1000, color: UI.text, fontSize: 15 }}>{chart.label} (8 dernières)</div>
            <div style={{ color: UI.muted, fontWeight: 850, fontSize: 12, marginTop: 4 }}>
              Unité: {chart.unit} — la barre orange = activité sélectionnée
            </div>
          </div>
          <Badge variant="soft">Sans lib</Badge>
        </div>

        <div style={{ marginTop: 10, overflowX: "auto" }}>
          <MiniBars values={chart.values} width={740} height={96} highlightIndex={highlightIndex} />
        </div>
      </Card>
    </div>
  );
}

export default function App() {
  return (
    <div
      style={{
        minHeight: "100vh",
        background: `radial-gradient(1000px 500px at 20% 10%, rgba(252,76,2,0.20), transparent 60%),
                     radial-gradient(900px 450px at 80% 0%, rgba(61,220,151,0.12), transparent 55%),
                     ${UI.bg}`,
        color: UI.text,
      }}
    >
      <div style={{ maxWidth: 980, margin: "0 auto", padding: 18 }}>
        <header style={{ marginBottom: 14, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <Link to="/" style={{ textDecoration: "none", color: UI.text }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <div
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 12,
                  background: UI.accent,
                  boxShadow: "0 12px 26px rgba(252,76,2,0.25)",
                }}
              />
              <div>
                <div style={{ fontWeight: 1100, letterSpacing: -0.2, fontSize: 16 }}>CoachDev Sport</div>
                <div style={{ fontSize: 12, color: UI.sub, fontWeight: 800 }}>Style Strava-like (MVP)</div>
              </div>
            </div>
          </Link>

          <Badge variant="neutral">Local</Badge>
        </header>

        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/activity/:id" element={<ActivityDetail />} />
        </Routes>

        <footer style={{ marginTop: 18, paddingBottom: 10, color: UI.muted, fontSize: 12, fontWeight: 800 }}>
          © CoachDev Sport — UI MVP
        </footer>
      </div>
    </div>
  );
}
