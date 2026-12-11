/**
 * Single shared student identity & natural sort comparator used consistently
 * across Live Roster, Session Override, Summary Table, Roll-Call Grid, and Exports.
 */
export function getStudentRegNo(student) {
  if (!student) return "";
  if (student.registration_number) return String(student.registration_number);
  if (!student.email) return "";
  return student.email.split("@")[0];
}

export function getStudentDisplayName(student) {
  if (!student) return "";
  return student.full_name || getStudentRegNo(student) || student.email || "Student";
}

export function compareStudentsByRegNo(a, b) {
  const regA = getStudentRegNo(a);
  const regB = getStudentRegNo(b);
  return regA.localeCompare(regB, undefined, { numeric: true, sensitivity: "base" });
}

export function sortStudentsByRegNo(students = []) {
  return [...students].sort(compareStudentsByRegNo);
}
