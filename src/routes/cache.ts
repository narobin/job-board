export function setCacheControl(
  c: { env: { ENVIRONMENT: string }; header: (name: string, value: string) => void },
  value: string
): void {
  if (c.env.ENVIRONMENT !== "development") {
    c.header("Cache-Control", value);
  }
}
