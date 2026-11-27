import { z } from 'zod';

/**
 * Normalizes Sri Lankan phone numbers into canonical E.164 format (+94XXXXXXXXX).
 * Accepts: 0771234567, 771234567, +94771234567, 94771234567, with spaces/dashes.
 */
export function normalizeSriLankanPhone(input: string): string {
  const cleaned = input.replace(/[\s\-()]/g, '');
  if (/^\+94\d{9}$/.test(cleaned)) {
    return cleaned;
  }
  if (/^94\d{9}$/.test(cleaned)) {
    return `+${cleaned}`;
  }
  if (/^0\d{9}$/.test(cleaned)) {
    return `+94${cleaned.slice(1)}`;
  }
  if (/^\d{9}$/.test(cleaned)) {
    return `+94${cleaned}`;
  }
  throw new Error('Invalid Sri Lankan phone number. Expected format such as 0771234567 or +94771234567.');
}

export const phoneSchema = z
  .string()
  .trim()
  .min(9, 'Phone number is required')
  .max(20, 'Phone number is too long')
  .transform((val, ctx) => {
    try {
      return normalizeSriLankanPhone(val);
    } catch (err) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: err instanceof Error ? err.message : 'Invalid phone number',
      });
      return z.NEVER;
    }
  });

export const languageSchema = z.enum(['en', 'ta', 'si']);

export const roleCodeSchema = z.enum([
  'SUPER_ADMIN',
  'COUNTRY_COORDINATOR',
  'PROVINCIAL_COORDINATOR',
  'DISTRICT_COORDINATOR',
  'DIVISIONAL_COORDINATOR',
  'VADDARA_PRESIDENT',
  'BOARD_MEMBER',
]);

export const loginSchema = z.object({
  phoneNumber: phoneSchema,
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
});

export const createUserSchema = z.object({
  phoneNumber: phoneSchema,
  fullName: z.string().trim().min(2, 'Full name is required').max(120),
  password: z.string().min(8, 'Temporary password must be at least 8 characters').max(128),
  preferredLanguage: languageSchema.default('en'),
  roleCode: roleCodeSchema,
  geographicUnitId: z.string().uuid().nullable(),
});

export const updateUserStatusSchema = z.object({
  isActive: z.boolean(),
  reason: z.string().trim().min(3, 'A reason is required for audit logging').max(300),
});

export const resetPasswordSchema = z.object({
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(128),
  reason: z.string().trim().min(3, 'A reason is required for audit logging').max(300),
});

export const assignAdditionalRoleSchema = z.object({
  roleCode: roleCodeSchema,
  geographicUnitId: z.string().uuid().nullable(),
  reason: z.string().trim().min(3, 'A reason is required').max(300),
});

export const appointAlternatePresidentSchema = z.object({
  userId: z.string().uuid(),
  vaddaraId: z.string().uuid(),
  reason: z.string().trim().min(5, 'Official appointment reason is required').max(500),
});

export const verificationDecisionSchema = z
  .object({
    decision: z.enum(['VERIFY', 'REJECT']),
    reason: z.string().trim().max(1000).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.decision === 'REJECT' && (!data.reason || data.reason.trim().length < 5)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reason'],
        message: 'A formal reason (at least 5 characters) is mandatory when rejecting a project.',
      });
    }
  });

export const projectCategories = [
  'ROADS_TRANSPORT',
  'DRINKING_WATER',
  'DRAINAGE_FLOOD',
  'COMMUNITY_BUILDINGS',
  'SCHOOLS_EDUCATION',
  'HEALTHCARE',
  'ELECTRICITY_LIGHTING',
  'COMMUNITY_INFRASTRUCTURE',
  'AGRICULTURE_INFRASTRUCTURE',
  'OTHER',
] as const;

export type ProjectCategory = (typeof projectCategories)[number];
export type RoleCode = z.infer<typeof roleCodeSchema>;
export type LanguageCode = z.infer<typeof languageSchema>;
