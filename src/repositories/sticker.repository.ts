import { MongoInitializer } from "@/init";
import {
  insertStickerSchema,
  type CreateStickerPayload,
  type Sticker,
  type StickerRepository as IStickerRepository,
} from "@/models";
import type { PaginationOptions, RepositoryPaginatedResult } from "@/types";
import type { ObjectId } from "mongodb";

export class StickerRepository implements IStickerRepository {
  private get collection() {
    return MongoInitializer.getDb().collection<Sticker>("stickers");
  }

  async findAll(
    pagination?: PaginationOptions,
  ): Promise<RepositoryPaginatedResult<Sticker>> {
    let cursor = this.collection.find();

    if (pagination) {
      cursor = cursor
        .skip((pagination.page - 1) * pagination.limit)
        .limit(pagination.limit);
    }

    const [data, total] = await Promise.all([
      cursor.toArray(),
      this.collection.countDocuments(),
    ]);

    return {
      data,
      total,
    };
  }

  async findById(id: ObjectId): Promise<Sticker | null> {
    const sticker = await this.collection.findOne({ _id: id });
    return sticker;
  }

  async findByUserId(userId: ObjectId): Promise<Sticker[]> {
    const stickers = await this.collection.find({ user_id: userId }).toArray();
    return stickers;
  }

  async findByPackId(packId: ObjectId): Promise<Sticker[]> {
    const stickers = await this.collection.find({ pack_id: packId }).toArray();
    return stickers;
  }

  async countByPackId(packId: ObjectId): Promise<number> {
    return this.collection.countDocuments({ pack_id: packId });
  }


  async create(stickerData: CreateStickerPayload): Promise<Sticker | null> {
    const parsedData = insertStickerSchema.parse(stickerData);

    const result = await this.collection.insertOne(parsedData as Sticker);
    if (!result.insertedId) return null;
    return this.collection.findOne({ _id: result.insertedId });
  }

  async update(
    id: ObjectId,
    userId: ObjectId,
    updateData: Partial<Sticker>,
  ): Promise<Sticker | null> {
    const result = await this.collection.findOneAndUpdate(
      { _id: id, user_id: userId },
      {
        $set: {
          ...updateData,
          updated_at: new Date(),
        },
      },
      { returnDocument: "after" },
    );

    return result;
  }

  async delete(id: ObjectId, userId: ObjectId): Promise<boolean> {
    const result = await this.collection.deleteOne({
      _id: id,
      user_id: userId,
    });
    return result.deletedCount > 0;
  }

  async countByUserSince(userId: ObjectId, since: Date): Promise<number> {
    return this.collection.countDocuments({
      user_id: userId,
      created_at: { $gte: since },
    });
  }
}
