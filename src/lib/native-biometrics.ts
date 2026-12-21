import { Capacitor } from '@capacitor/core';
import { NativeBiometric } from '@capgo/capacitor-native-biometric';

export interface BiometricCheckResult {
  verified: boolean;
  skipped?: boolean;
  error?: string;
}

/**
 * Prompts native fingerprint/face verification when running on a device with enrolled biometrics.
 * Gracefully skips on web or devices without biometric hardware/enrollment.
 */
export async function verifyBiometricIfAvailable(
  reason: string
): Promise<BiometricCheckResult> {
  if (!Capacitor.isNativePlatform()) {
    return { verified: true, skipped: true };
  }

  try {
    const availability = await NativeBiometric.isAvailable({ useFallback: true });
    if (!availability.isAvailable) {
      return { verified: true, skipped: true };
    }

    await NativeBiometric.verifyIdentity({
      reason,
      title: 'FastestHR Verification',
      subtitle: reason,
      useFallback: true,
    });

    return { verified: true };
  } catch (err: any) {
    const message = err?.message || 'Biometric verification was cancelled or failed.';
    return { verified: false, error: message };
  }
}
