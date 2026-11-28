import {
  PACK_CATEGORIES,
  PACK_MODERATION_ACTIONS,
  PACK_MODERATION_STATUSES,
  PACK_SUBSCRIPTION_TYPES,
  packCategoryEnum,
  packModerationActionEnum,
  packModerationStatusEnum,
  packSubscriptionTypeEnum,
  stickerPackSchema,
  type PackCategory,
  type PackModerationAction,
  type PackModerationStatus,
  type PackSubscriptionType,
} from "@/schemas";
import { z } from "zod";

export {
  PACK_CATEGORIES,
  PACK_MODERATION_ACTIONS,
  PACK_MODERATION_STATUSES,
  PACK_SUBSCRIPTION_TYPES,
  packCategoryEnum,
  packModerationActionEnum,
  packModerationStatusEnum,
  packSubscriptionTypeEnum,
};
export type {
  PackCategory,
  PackModerationAction,
  PackModerationStatus,
  PackSubscriptionType,
};

export const insertStickerPackSchema = stickerPackSchema.omit({ _id: true });
export type StickerPack = z.infer<typeof stickerPackSchema>;
export type CreateStickerPackPayload = z.input<typeof insertStickerPackSchema>;
