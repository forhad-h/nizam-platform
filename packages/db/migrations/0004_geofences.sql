-- Geofences (Plan 08): an annotation's role and severity in the projection,
-- so the API can find every geofence with one query.
ALTER TABLE map_annotations
  ADD COLUMN role TEXT CHECK (role IN ('geofence')),
  ADD COLUMN severity TEXT CHECK (severity IN ('info', 'warning', 'critical'));
CREATE INDEX map_annotations_geofences ON map_annotations (document) WHERE role = 'geofence';
