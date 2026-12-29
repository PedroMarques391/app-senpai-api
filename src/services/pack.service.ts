import { MAX_STICKERS_PER_PACK, MIN_STICKERS_PER_PACK } from "@/constants";
import type {
  CreatePackDto,
  PackRepositoryOptions,
  StickerFit,
  UpdatePackDto,
} from "@/dtos";
import {
  AppError,
  MaxStrikesReachedError,
  PackNotFoundError,
  PackReportedCannotBePublicError,
  PackRestrictedCannotBePublicError,
  PackRulesError,
} from "@/errors";
import type { Sticker, StickerPack } from "@/models";
import type { MediaQueue } from "@/queues";
import type {
  PackRepository,
  StickerRepository,
  UserRepository,
} from "@/repositories";
import type { PaginatedResult, PaginationOptions } from "@/types";
import { PackModerationHelper, PermissionHelper, UserHelper } from "@/helpers";
import { MongoUtils } from "@/utils";
import type { ObjectId } from "mongodb";
import type { UploadService } from "./upload.service";

export class PackService {
  constructor(
    private readonly packRepository: PackRepository,
    private readonly stickerRepository: StickerRepository,
    private readonly userRepository: UserRepository,
    private readonly uploadService: UploadService,
    private readonly mediaQueue: MediaQueue,
  ) {}

  async createPack(
    userId: string,
    publisher: string,
    packData: CreatePackDto,
    fit: StickerFit = "fill",
  ): Promise<StickerPack | null> {
    const userObjectId = MongoUtils.toObjectId(
      userId,
      "ID de usuário inválido",
    );

    if (!publisher) {
      throw new AppError(
        "O nome do criador do pacote é obrigatório.",
        400,
        "PUBLISHER_REQUIRED",
      );
    }

    const user = await this.userRepository.find({ _id: userObjectId });
    const isRestricted = UserHelper.isRestricted(user);

    if (packData.is_public === true && isRestricted) {
      throw new MaxStrikesReachedError();
    }

    const sanitizedTags = packData.tags?.map((tag) => tag.toLowerCase().trim());
    const { stickers, ...packFields } = packData;

    if (!stickers || stickers.length < MIN_STICKERS_PER_PACK) {
      throw new PackRulesError("min");
    }

    if (stickers.length > MAX_STICKERS_PER_PACK) {
      throw new PackRulesError("max");
    }

    const firstType = stickers[0].type;
    if (stickers.some((s) => s.type !== firstType)) {
      throw new PackRulesError("type_mismatch");
    }

    const { targetCoverIndex, initialCoverUrl } = this.resolveCoverSelection(
      stickers,
      packFields.icon_url,
      packFields.cover_url,
    );

    const pack = await this.packRepository.create({
      ...packFields,
      icon_url: packFields.icon_url || initialCoverUrl,
      cover_url: initialCoverUrl,
      tags: sanitizedTags,
      user_id: userObjectId,
      publisher,
      subscription_type: user?.subscription?.plan ?? "FREE",
      stickers_count: stickers.length,
    });
    if (!pack) {
      throw new AppError(
        "Não foi possível criar o pacote de figurinhas agora. Tente novamente em instantes.",
        500,
        "PACK_CREATION_FAILED",
      );
    }

    const isVipMaster = user?.subscription?.type === "MESTRE";
    const staticCount = stickers.filter((s) => s.type === "static").length;
    const animatedCount = stickers.filter((s) => s.type === "dynamic").length;

    const createdStickers = await Promise.all(
      stickers.map((sticker) =>
        this.stickerRepository.create({
          ...sticker,
          author: isVipMaster && sticker.author ? sticker.author : publisher,
          pack_id: pack._id,
          user_id: userObjectId,
        }),
      ),
    );

    await Promise.allSettled(
      createdStickers.flatMap((sticker, index) => {
        if (!sticker?.file_key) return [];
        return this.mediaQueue.addJob("process-media", {
          type: sticker.type === "dynamic" ? "animated" : "static",
          tempKey: sticker.file_key,
          packId: pack._id.toString(),
          stickerId: sticker._id.toString(),
          userId: userObjectId.toString(),
          isPackCover: index === targetCoverIndex,
          fit,
        });
      }),
    );

    if (staticCount > 0) {
      await this.userRepository.incrementStickersCount(
        userObjectId,
        "static",
        staticCount,
      );
    }
    if (animatedCount > 0) {
      await this.userRepository.incrementStickersCount(
        userObjectId,
        "dynamic",
        animatedCount,
      );
    }

    const totalBytes = stickers.reduce(
      (sum, s) => sum + (s.size_bytes ?? 0),
      0,
    );
    if (totalBytes > 0) {
      await this.userRepository.incrementStorageUsedBytes(
        userObjectId,
        totalBytes,
      );
    }

    return pack;
  }

  async findManyPacks(
    options: PackRepositoryOptions,
    pagination: PaginationOptions,
  ): Promise<PaginatedResult<StickerPack>> {
    const page = pagination.page > 0 ? pagination.page : 1;
    const limit = pagination.limit > 0 ? Math.min(pagination.limit, 50) : 20;

    const paginationOptions: PaginationOptions = { page, limit };

    const repositoryOptions: PackRepositoryOptions = {
      is_public: true,
      category: options.category,
      search: options.search,
      tags: options.tags?.map((tag) => tag.toLowerCase().trim()),
      sort: options.sort ?? "recent",
      order: options.order ?? "desc",
      min_stickers: options.min_stickers,
      max_stickers: options.max_stickers,
    };

    const { data, total } = await this.packRepository.findAll(
      repositoryOptions,
      paginationOptions,
    );

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    };
  }

  async findPackById(id: string): Promise<StickerPack | null> {
    const packObjectId = MongoUtils.toObjectId(id, "ID do pacote inválido");
    const pack = await this.packRepository.findById(packObjectId);
    return pack;
  }

  async findByUserId(
    userId: string,
    currentUserId: string,
  ): Promise<StickerPack[]> {
    const userObjectId = MongoUtils.toObjectId(
      userId,
      "ID de usuário inválido",
    );
    const currentUserIdObject = MongoUtils.toObjectId(
      currentUserId,
      "ID de usuário inválido",
    );

    const packs = await this.packRepository.findByUserId(userObjectId);
    if (packs.length === 0) {
      return [];
    }

    PermissionHelper.verifyOwnership(
      currentUserIdObject,
      userObjectId,
      "pacotes do usuário",
    );

    return packs;
  }

  async updatePack(
    id: string,
    userId: string,
    updateData: UpdatePackDto,
  ): Promise<StickerPack | null> {
    const packObjectId = MongoUtils.toObjectId(id, "ID do pacote inválido");
    const userObjectId = MongoUtils.toObjectId(
      userId,
      "ID de usuário inválido",
    );

    const existingPack = await this.packRepository.findById(packObjectId);
    if (!existingPack) {
      throw new PackNotFoundError();
    }

    PermissionHelper.verifyOwnership(
      existingPack.user_id,
      userObjectId,
      "pacote",
    );

    if (updateData.is_public === true) {
      if (
        !PackModerationHelper.canBeMadePublic(existingPack.moderation_status)
      ) {
        throw existingPack.moderation_status === "restricted"
          ? new PackRestrictedCannotBePublicError()
          : new PackReportedCannotBePublicError();
      }

      const user = await this.userRepository.find({ _id: userObjectId });
      const isRestricted = UserHelper.isRestricted(user);

      if (isRestricted) {
        throw new MaxStrikesReachedError();
      }
    }

    const pack = await this.packRepository.update(
      packObjectId,
      userObjectId,
      updateData,
    );
    if (!pack) {
      throw new AppError(
        "Não foi possível atualizar o pacote de figurinhas. Tente novamente em instantes.",
        500,
        "PACK_UPDATE_FAILED",
      );
    }

    return pack;
  }

  async deletePack(id: string, userId: string): Promise<boolean> {
    const packObjectId = MongoUtils.toObjectId(id, "ID do pacote inválido");
    const userObjectId = MongoUtils.toObjectId(
      userId,
      "ID de usuário inválido",
    );

    const existingPack = await this.packRepository.findById(packObjectId);
    if (!existingPack) {
      throw new PackNotFoundError();
    }

    PermissionHelper.verifyOwnership(
      existingPack.user_id,
      userObjectId,
      "pacote",
    );

    const packStickers =
      await this.stickerRepository.findByPackId(packObjectId);

    const result = await this.packRepository.delete(packObjectId, userObjectId);
    if (!result) {
      throw new AppError(
        "Não foi possível excluir o pacote de figurinhas. Tente novamente em instantes.",
        500,
        "PACK_DELETE_FAILED",
      );
    }

    if (existingPack.icon_file_key) {
      await this.uploadService.deleteQuietly(existingPack.icon_file_key);
    }
    if (existingPack.cover_file_key) {
      await this.uploadService.deleteQuietly(existingPack.cover_file_key);
    }

    await this.releasePackResources(userObjectId, packStickers);

    return result;
  }

  async releasePackResources(
    ownerId: ObjectId,
    packStickers: Sticker[],
  ): Promise<string[]> {
    if (packStickers.length === 0) {
      return [];
    }

    const staticCount = packStickers.filter(
      (sticker) => sticker.type === "static",
    ).length;
    const animatedCount = packStickers.filter(
      (sticker) => sticker.type === "dynamic",
    ).length;
    const totalBytesFreed = packStickers.reduce(
      (sum, sticker) => sum + (sticker.size_bytes ?? 0),
      0,
    );

    if (staticCount > 0) {
      await this.userRepository.incrementStickersCount(
        ownerId,
        "static",
        -staticCount,
      );
    }
    if (animatedCount > 0) {
      await this.userRepository.incrementStickersCount(
        ownerId,
        "dynamic",
        -animatedCount,
      );
    }
    if (totalBytesFreed > 0) {
      await this.userRepository.incrementStorageUsedBytes(
        ownerId,
        -totalBytesFreed,
      );
    }

    const fileKeysToDelete = packStickers
      .map((sticker) => sticker.file_key || sticker.cloudinary_id)
      .filter((id): id is string => Boolean(id));

    if (fileKeysToDelete.length > 0) {
      await this.uploadService.deleteManyQuietly(fileKeysToDelete);
    }

    return fileKeysToDelete;
  }

  private resolveCoverSelection(
    stickers: NonNullable<CreatePackDto["stickers"]>,
    candidateUrl?: string,
    explicitCoverUrl?: string,
  ): { targetCoverIndex: number; initialCoverUrl?: string } {
    const candidate = candidateUrl?.trim();
    const chosenIndex = candidate
      ? stickers.findIndex(
          (s) =>
            s &&
            (s.sticker_url === candidate ||
              (s.file_key && candidate.includes(s.file_key))),
        )
      : -1;

    const targetCoverIndex = chosenIndex >= 0 ? chosenIndex : 0;
    const initialCoverUrl =
      explicitCoverUrl ||
      candidateUrl ||
      stickers[targetCoverIndex]?.sticker_url;

    return { targetCoverIndex, initialCoverUrl };
  }

  async incrementDownloadsCount(id: string): Promise<boolean> {
    const packObjectId = MongoUtils.toObjectId(id, "ID do pacote inválido");
    return this.packRepository.incrementDownloadsCount(packObjectId);
  }

  async getPacksStats(): Promise<{
    total_packs: number;
    public_packs: number;
    private_packs: number;
    total_stickers: number;
  }> {
    const [allPacks, publicPacks, allStickers] = await Promise.all([
      this.packRepository.findAll(
        { sort: "recent", order: "desc" },
        { page: 1, limit: 1 },
      ),
      this.packRepository.findAll(
        { is_public: true, sort: "recent", order: "desc" },
        { page: 1, limit: 1 },
      ),
      this.stickerRepository.findAll({ page: 1, limit: 1 }),
    ]);

    const totalPacks = allPacks.total;
    const publicPacksCount = publicPacks.total;
    const privatePacksCount = Math.max(0, totalPacks - publicPacksCount);

    return {
      total_packs: totalPacks,
      public_packs: publicPacksCount,
      private_packs: privatePacksCount,
      total_stickers: allStickers.total,
    };
  }
}
