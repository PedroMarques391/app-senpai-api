import {
  createPackDtoSchema,
  listPackQuerySchema,
  reportPackBodySchema,
  reportPackQuerySchema,
  stickerFitEnum,
  updatePackDtoSchema,
} from "@/dtos";
import { ServiceFactory } from "@/factories";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import z from "zod";

const PACK_STATS_CACHE_KEY = "pack:stats";
const PACK_STATS_CACHE_TTL_SECONDS = 60 * 5;

export const packRoutes: FastifyPluginAsyncZod = async (app) => {
  const packService = ServiceFactory.getPackService();
  const packFavoriteService = ServiceFactory.getPackFavoriteService();
  const packReportService = ServiceFactory.getPackReportService(app.redis);
  const cacheService = ServiceFactory.getCacheService(app.redis);
  const creationQuotaService = ServiceFactory.getCreationQuotaService();
  const profileService = ServiceFactory.getProfileService(app.redis);

  app.get(
    "/",
    {
      schema: {
        querystring: listPackQuerySchema,
      },
      preHandler: async (request, reply) => {
        if (request.query.user) {
          return app.authenticate(request, reply);
        }
      },
    },
    async (request, reply) => {
      const {
        user,
        search,
        tags,
        category,
        page,
        limit,
        sort,
        order,
        min_stickers,
        max_stickers,
      } = request.query;

      if (user) {
        const cacheKey = `pack:user:${user}`;
        const cached = await cacheService.get(cacheKey);

        if (cached) {
          return reply.status(200).send({ success: true, packs: cached });
        }

        const packs = await packService.findByUserId(user, request.user._id);
        await cacheService.set(cacheKey, packs, 60 * 60 * 24);
        return reply.status(200).send({ success: true, packs });
      }

      const hasFilters = Boolean(
        search ||
        category ||
        (tags && tags.length > 0) ||
        min_stickers !== undefined ||
        max_stickers !== undefined,
      );
      const cacheKey = !hasFilters
        ? `pack:list:${page || 1}:${limit || 20}:${sort || "recent"}:${order || "desc"}`
        : null;

      if (cacheKey) {
        const cached = await cacheService.get(cacheKey);
        if (cached) {
          return reply.status(200).send({
            success: true,
            data: cached,
          });
        }
      }

      const result = await packService.findManyPacks(
        {
          search,
          tags,
          category,
          sort,
          order,
          min_stickers,
          max_stickers,
        },
        {
          page,
          limit,
        },
      );

      if (cacheKey) {
        await cacheService.set(cacheKey, result, 60 * 60 * 24);
      }

      return reply.status(200).send({
        success: true,
        data: result,
      });
    },
  );

  app.post(
    "/",
    {
      onRequest: [app.authenticate],
      preHandler: [
        app.checkPackCreationQuota,
        app.requireVerifiedEmail,
        app.requireVerifiedNumber,
      ],
      schema: {
        body: createPackDtoSchema.extend({
          fit: stickerFitEnum.default("fill"),
        }),
      },
    },
    async (request, reply) => {
      const { fit, ...packData } = request.body;

      const pack = await packService.createPack(
        request.user._id,
        request.user.userName,
        packData,
        fit,
      );

      const stickerCount = packData.stickers?.length ?? 0;
      const profile = await profileService.getProfile(request.user._id);

      await creationQuotaService.recordUsage(
        request.user._id,
        request.body.pack_name,
        stickerCount,
        profile?.premium === true,
      );

      await Promise.all([
        cacheService.delPattern("pack:list:*"),
        cacheService.del(`pack:user:${request.user._id}`),
        cacheService.del(PACK_STATS_CACHE_KEY),
        profileService.invalidateProfile(request.user._id),
      ]);

      return reply.status(201).send({
        success: true,
        message: "Pacote criado com sucesso",
        pack,
      });
    },
  );

  app.get(
    "/stats",
    {
      schema: {
        response: {
          200: z.object({
            success: z.literal(true),
            stats: z.object({
              total_packs: z.number().int().nonnegative(),
              public_packs: z.number().int().nonnegative(),
              private_packs: z.number().int().nonnegative(),
              total_stickers: z.number().int().nonnegative(),
            }),
          }),
        },
      },
    },
    async (_request, reply) => {
      const stats = await cacheService.getOrSet(
        PACK_STATS_CACHE_KEY,
        () => packService.getPacksStats(),
        PACK_STATS_CACHE_TTL_SECONDS,
      );

      return reply.status(200).send({
        success: true,
        stats,
      });
    },
  );

  app.get(
    "/:id",
    { schema: { params: z.object({ id: z.string() }) } },
    async (request, reply) => {
      const cacheKey = `pack:${request.params.id}`;
      const cached = await cacheService.get(cacheKey);

      if (cached) {
        return reply.status(200).send({ success: true, pack: cached });
      }

      const pack = await packService.findPackById(request.params.id);
      if (!pack) {
        return reply.status(404).send({
          success: false,
          message: "Pacote não encontrado",
        });
      }

      await cacheService.set(cacheKey, pack, 60 * 60 * 24);
      return reply.status(200).send({ success: true, pack });
    },
  );

  app.put(
    "/:id",
    {
      onRequest: [app.authenticate],
      schema: {
        params: z.object({ id: z.string() }),
        body: updatePackDtoSchema,
      },
    },
    async (request, reply) => {
      const pack = await packService.updatePack(
        request.params.id,
        request.user._id,
        request.body,
      );

      await Promise.all([
        cacheService.del(`pack:${request.params.id}`),
        cacheService.delPattern("pack:list:*"),
        cacheService.del(`pack:user:${request.user._id}`),
        cacheService.del(PACK_STATS_CACHE_KEY),
      ]);

      return reply.status(200).send({
        success: true,
        message: "Pacote atualizado com sucesso",
        pack,
      });
    },
  );

  app.delete(
    "/:id",
    {
      onRequest: [app.authenticate],
      schema: { params: z.object({ id: z.string() }) },
    },
    async (request, reply) => {
      await packService.deletePack(request.params.id, request.user._id);

      await Promise.all([
        cacheService.del(`pack:${request.params.id}`),
        cacheService.delPattern("pack:list:*"),
        cacheService.del(`pack:user:${request.user._id}`),
        cacheService.delPattern("stickers:pack:*"),
        cacheService.del(PACK_STATS_CACHE_KEY),
        profileService.invalidateProfile(request.user._id),
      ]);

      return reply.status(200).send({
        success: true,
        message: "Pacote deletado com sucesso",
      });
    },
  );

  app.post(
    "/:id/favorite",
    {
      onRequest: [app.authenticate],
      schema: { params: z.object({ id: z.string() }) },
    },
    async (request, reply) => {
      const result = await packFavoriteService.toggleFavorite(
        request.params.id,
        request.user._id,
      );

      await Promise.all([
        cacheService.del(`pack:${request.params.id}`),
        cacheService.delPattern("pack:list:*"),
      ]);

      return reply.status(200).send({
        success: true,
        isFavorite: result.isFavorite,
        message: result.isFavorite
          ? "Pacote adicionado aos favoritos"
          : "Pacote removido dos favoritos",
      });
    },
  );

  app.post(
    "/:id/download",
    {
      schema: { params: z.object({ id: z.string() }) },
    },
    async (request, reply) => {
      const updated = await packService.incrementDownloadsCount(
        request.params.id,
      );

      if (!updated) {
        return reply.status(404).send({
          success: false,
          message: "Pacote não encontrado",
        });
      }

      await Promise.all([
        cacheService.del(`pack:${request.params.id}`),
        cacheService.delPattern("pack:list:*"),
      ]);

      return reply.status(200).send({
        success: true,
        message: "Download contabilizado com sucesso",
      });
    },
  );

  app.post(
    "/report",
    {
      onRequest: [app.authenticate],
      config: {
        rateLimit: {
          max: 5,
          timeWindow: 60 * 1000,
        },
      },
      schema: {
        querystring: reportPackQuerySchema,
        body: reportPackBodySchema,
      },
    },
    async (request, reply) => {
      const { id } = request.query;
      const result = await packReportService.reportPack(
        id,
        request.user._id,
        request.body,
      );

      return reply.status(200).send(result);
    },
  );
};
