import { packCategoryEnum, stickerPackSchema } from "@/schemas";
import z from "zod";

export const updatePackDtoSchema = stickerPackSchema
  .pick({
    pack_name: true,
    icon_url: true,
    icon_file_key: true,
    cover_url: true,
    cover_file_key: true,
  })
  .extend({
    description: z.string().max(100),
    tags: z.array(z.string().trim().toLowerCase().min(2).max(20)).max(10),
    is_public: z.boolean(),
    category: packCategoryEnum,
  })
  .partial()
  .strict()
  .transform((data) => {
    const coverUrl = data.cover_url ?? data.icon_url;
    if (!coverUrl) {
      return data;
    }

    return {
      ...data,
      cover_url: data.cover_url ?? coverUrl,
      icon_url: data.icon_url ?? coverUrl,
    };
  });

export type UpdatePackDto = z.infer<typeof updatePackDtoSchema>;
