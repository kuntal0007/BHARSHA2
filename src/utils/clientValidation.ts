export interface ClientValidationResult {
  valid: boolean;
  sanitized: string;
  message?: string;
}

export function validateSearchInput(raw: string): ClientValidationResult {
  const sanitized = raw.replace(/[\u0000-\u001F\u007F]/g, '').trim().replace(/\s+/g, ' ');

  if (!sanitized) {
    return {
      valid: false,
      sanitized: '',
      message: 'Please enter your name or mobile number before searching.',
    };
  }

  if (sanitized.length > 100) {
    return {
      valid: false,
      sanitized,
      message: 'Please keep your search under 100 characters.',
    };
  }

  const hasLetters = /[a-zA-Z\u0900-\u0DFF]/.test(sanitized);
  const hasDigits = /\d/.test(sanitized);

  if (!hasLetters && hasDigits) {
    const stripped = sanitized.replace(/[\s\-().+]/g, '');
    if (!/^\d+$/.test(stripped)) {
      return {
        valid: false,
        sanitized,
        message: 'Please enter a valid 10-digit Indian mobile number (with or without +91).',
      };
    }

    let digits = stripped;
    if (digits.length === 12 && digits.startsWith('91')) {
      digits = digits.slice(2);
    } else if (digits.length === 11 && digits.startsWith('0')) {
      digits = digits.slice(1);
    }

    if (!/^[6-9]\d{9}$/.test(digits)) {
      return {
        valid: false,
        sanitized,
        message: 'Please enter a valid 10-digit Indian mobile number (with or without +91).',
      };
    }

    return { valid: true, sanitized };
  }

  const nonSpaceLength = sanitized.replace(/\s+/g, '').length;
  if (nonSpaceLength < 2) {
    return {
      valid: false,
      sanitized,
      message: 'Please enter at least 2 characters of a name or a 10-digit mobile number.',
    };
  }

  return { valid: true, sanitized };
}
