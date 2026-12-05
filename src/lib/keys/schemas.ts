import { z } from "zod";
import { KEY_PROVIDER_IDS } from "./types";

const metadataValue = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
]);

export const createKeySchema = z.object({
  provider: z.enum(KEY_PROVIDER_IDS),
  label: z.string().trim().min(1).max(120),
  secret: z.string().min(1).max(16 * 1024),
  role: z.enum(["api", "management"]).optional(),
  accountId: z.string().trim().max(200).optional(),
  email: z.string().trim().max(320).optional(),
  expiresAt: z.string().trim().min(1).max(64).optional(),
  metadata: z.record(z.string(), metadataValue).optional(),
});

export const updateKeySchema = z.object({
  label: z.string().trim().min(1).max(120),
});

export const provisionKeySchema = z.object({
  provider: z.literal("openrouter"),
  label: z.string().trim().min(1).max(120),
  limit: z.number().positive().optional(),
  limitReset: z.enum(["daily", "weekly", "monthly"]).optional(),
  expiresAt: z.string().trim().min(1).max(64).optional(),
  includeByokInLimit: z.boolean().optional(),
  managementKeyId: z.string().trim().min(1).max(200).optional(),
});

export const rotateKeySchema = z
  .object({
    managementKeyId: z.string().trim().min(1).max(200).optional(),
    newSecret: z.string().min(1).max(16 * 1024).optional(),
  })
  .optional();
