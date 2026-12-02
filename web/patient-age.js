export function patientAge(birthDate, today = new Date()) {
  if (!birthDate) return "—";
  const [year, month, day] = birthDate.split("-").map(Number);
  let years = today.getFullYear() - year;
  const currentMonth = today.getMonth() + 1;
  if (currentMonth < month || (currentMonth === month && today.getDate() < day))
    years--;
  if (!Number.isInteger(years) || years < 0) return "—";
  return years === 1 ? "1 ano" : years + " anos";
}
