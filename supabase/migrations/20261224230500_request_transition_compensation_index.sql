-- Deleting a request checks whether any transition still compensates the ones being deleted.
--
-- request_transitions.compensates_transition_id references the same table and had no index, so
-- PostgreSQL read every transition once per deleted transition. The data lifecycle job and early
-- deletion both delete requests this way. Only an undo sets the column, so the index holds just
-- those rows and other inserts skip it.
create index request_transitions_compensates_idx
  on public.request_transitions (compensates_transition_id)
  where compensates_transition_id is not null;
