/**
 * Validates Change Password form inputs.
 * Returns an error string if invalid, or null if valid.
 */
export function validatePasswordChange({ currentPassword, newPassword, confirmPassword }) {
  if (!currentPassword || !newPassword || !confirmPassword) {
    return 'All password fields are required.';
  }
  if (newPassword.length < 8) {
    return 'New password must contain at least 8 characters.';
  }
  if (newPassword !== confirmPassword) {
    return 'New password and confirmation do not match.';
  }
  if (newPassword === currentPassword) {
    return 'New password must be different from your current password.';
  }
  return null;
}
