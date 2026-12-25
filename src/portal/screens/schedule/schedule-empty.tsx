import "./schedule.css";
import "@/portal/screens/schedule/week/schedule-week.css";

/** The Schedule before the practice has a provider to show. */
export function ScheduleEmpty() {
  return (
    <section className="wgi-schedule">
      <h1 className="wgi-schedule-title">Schedule</h1>
      <p className="wgi-schedule-message">No providers yet.</p>
    </section>
  );
}
