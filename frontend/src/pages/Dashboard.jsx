import TeacherConsole from "./teacher/TeacherConsole";

/**
 * Backwards-compatible Dashboard entry point delegating to the modular TeacherConsole.
 */
export default function Dashboard(props) {
  return <TeacherConsole {...props} />;
}
