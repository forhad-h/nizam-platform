-- Security labels on annotations (Plan 06).
-- Each annotation's label, as written in its Yjs document; unlabelled
-- annotations are stored with their document's level. Rows from before this
-- migration get a label the next time their document is stored.
ALTER TABLE map_annotations
  ADD COLUMN classification TEXT CHECK (classification IN ('UNCLASSIFIED', 'FOUO', 'CONFIDENTIAL', 'SECRET', 'TOP_SECRET'));
CREATE INDEX map_annotations_classification ON map_annotations (classification);
