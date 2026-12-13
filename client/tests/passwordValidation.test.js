import assert from 'assert';
import { validatePasswordChange } from '../src/utils/passwordValidation.js';

// 1. Missing fields
assert.strictEqual(
  validatePasswordChange({ currentPassword: '', newPassword: 'Password123', confirmPassword: 'Password123' }),
  'All password fields are required.'
);
assert.strictEqual(
  validatePasswordChange({ currentPassword: 'OldPassword1', newPassword: '', confirmPassword: 'Password123' }),
  'All password fields are required.'
);
assert.strictEqual(
  validatePasswordChange({ currentPassword: 'OldPassword1', newPassword: 'Password123', confirmPassword: '' }),
  'All password fields are required.'
);

// 2. Minimum 8 characters
assert.strictEqual(
  validatePasswordChange({ currentPassword: 'OldPassword1', newPassword: 'short7', confirmPassword: 'short7' }),
  'New password must contain at least 8 characters.'
);

// 3. Mismatch
assert.strictEqual(
  validatePasswordChange({ currentPassword: 'OldPassword1', newPassword: 'NewPassword1', confirmPassword: 'NewPassword2' }),
  'New password and confirmation do not match.'
);

// 4. Same as current password
assert.strictEqual(
  validatePasswordChange({ currentPassword: 'SamePassword1', newPassword: 'SamePassword1', confirmPassword: 'SamePassword1' }),
  'New password must be different from your current password.'
);

// 5. Valid password change
assert.strictEqual(
  validatePasswordChange({ currentPassword: 'OldPassword1', newPassword: 'NewStrongPassword2', confirmPassword: 'NewStrongPassword2' }),
  null
);

console.log('✓ All frontend Change Password validation tests passed');
