export function sanitizeFourDigitPinInput(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 4);
}

export function isValidFourDigitPin(pin: string): boolean {
  return /^\d{4}$/.test(pin);
}
