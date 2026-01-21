from datetime import datetime
from sqlalchemy import Column, String, DateTime, Integer, Float
from app.db import Base


class Activity(Base):
    __tablename__ = "activities"

    id = Column(String, primary_key=True)  # uuid
    source_type = Column(String, nullable=False)  # fit|gpx|tcx
    source_file_name = Column(String, nullable=False)

    # Anti-doublon
    source_file_hash = Column(String, nullable=False, unique=True)

    imported_at_utc = Column(DateTime, nullable=False, default=datetime.utcnow)

    # Champs MVP pour analyses
    start_time_utc = Column(DateTime, nullable=True)
    duration_s = Column(Integer, nullable=True)
    distance_m = Column(Float, nullable=True)

    avg_hr = Column(Integer, nullable=True)
    max_hr = Column(Integer, nullable=True)

    avg_power = Column(Integer, nullable=True)
    avg_cadence = Column(Integer, nullable=True)

    title = Column(String, nullable=True)
