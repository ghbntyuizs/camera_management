export function integerSetting(name: string, fallback: number) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value < 1 || value > 2147483) throw new Error(`Giá trị không hợp lệ cho ${name}`);
  return value;
}
