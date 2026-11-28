import type { UserRepository } from "@/models";
import type { VipPlan, VipType } from "@/schemas";
import type {
  IBillingService,
  IRevenueCatEvent,
  IRevenuePayload,
} from "@/types";
import { MongoUtils } from "@/utils";
import type { ObjectId } from "mongodb";

export class BillingService implements IBillingService {
  private static readonly THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

  constructor(private readonly userRepository: UserRepository) {}

  private resolveExpiration(event: IRevenueCatEvent): Date {
    const defaultExpirationMs = Date.now() + BillingService.THIRTY_DAYS_MS;
    const eventExpirationMs = event.expiration_at_ms ?? defaultExpirationMs;
    const latestExpirationMs = Math.max(
      eventExpirationMs,
      event.grace_period_expiration_at_ms ?? 0,
    );

    return new Date(latestExpirationMs);
  }

  private async downgradeToFree(userObjectId: ObjectId): Promise<void> {
    await this.userRepository.update(
      { _id: userObjectId },
      {
        premium: false,
        subscription: {
          start: null,
          end: null,
          plan: null,
          type: "FREE",
        },
      },
    );
  }

  private async applyGracePeriod(
    userObjectId: ObjectId,
    event: IRevenueCatEvent,
    plan: VipPlan,
    type: VipType,
    startDate: Date,
  ): Promise<void> {
    const gracePeriodExpirationMs = event.grace_period_expiration_at_ms;
    if (!gracePeriodExpirationMs || gracePeriodExpirationMs <= Date.now()) {
      return;
    }

    const currentUser = await this.userRepository.find({ _id: userObjectId });
    if (!currentUser) {
      return;
    }

    const userExpirationMs = currentUser.subscription?.end
      ? new Date(currentUser.subscription.end).getTime()
      : 0;

    if (gracePeriodExpirationMs <= userExpirationMs) {
      return;
    }

    const currentSubscription = currentUser.subscription;
    const subscriptionType =
      currentSubscription.type !== "FREE" ? currentSubscription.type : type;

    await this.userRepository.update(
      { _id: userObjectId },
      {
        premium: true,
        subscription: {
          start: currentSubscription?.start ?? startDate,
          end: new Date(gracePeriodExpirationMs),
          plan: currentSubscription?.plan ?? plan,
          type: subscriptionType,
        },
      },
    );
  }

  async handleRevenueCatWebhook(payload: IRevenuePayload): Promise<void> {
    const event = payload.event;
    const userId = event.app_user_id;

    if (!userId) {
      console.warn("[Billing] Webhook received without 'app_user_id'");
      return;
    }

    const userObjectId = MongoUtils.toObjectId(
      userId,
      "ID de usuário inválido",
    );

    if (!userObjectId) {
      console.error(`[Billing] Invalid user ID received in webhook: ${userId}`);
      return;
    }

    const expirationDate = this.resolveExpiration(event);
    const isMasterPlan = event.product_id === "vip_mestre:basic-vip-mestre";
    const plan: VipPlan = isMasterPlan ? "VIP_MESTRE" : "VIP_PRO";
    const type: VipType = isMasterPlan ? "MESTRE" : "PRO";
    const startDate = new Date(event.purchased_at_ms);

    switch (event.type) {
      case "INITIAL_PURCHASE":
      case "RENEWAL":
      case "PRODUCT_CHANGE":
      case "UNCANCELLATION":
      case "SUBSCRIPTION_EXTENDED":
        await this.userRepository.update(
          { _id: userObjectId },
          {
            premium: true,
            subscription: {
              start: startDate,
              end: expirationDate,
              plan,
              type,
            },
          },
        );
        break;

      case "BILLING_ISSUE":
        await this.applyGracePeriod(userObjectId, event, plan, type, startDate);
        break;

      case "CANCELLATION": {
        if (event.cancel_reason === "CUSTOMER_SUPPORT") {
          await this.downgradeToFree(userObjectId);
          break;
        }

        if (
          event.grace_period_expiration_at_ms &&
          event.grace_period_expiration_at_ms > Date.now()
        ) {
          await this.applyGracePeriod(
            userObjectId,
            event,
            plan,
            type,
            startDate,
          );
          break;
        }

        const currentUser = await this.userRepository.find({
          _id: userObjectId,
        });
        const userExpirationMs = currentUser?.subscription?.end
          ? new Date(currentUser.subscription.end).getTime()
          : 0;
        const latestExpirationMs = Math.max(
          expirationDate.getTime(),
          userExpirationMs,
        );

        if (latestExpirationMs <= Date.now()) {
          await this.downgradeToFree(userObjectId);
        }

        break;
      }

      case "EXPIRATION": {
        if (
          event.grace_period_expiration_at_ms &&
          event.grace_period_expiration_at_ms > Date.now()
        ) {
          await this.applyGracePeriod(
            userObjectId,
            event,
            plan,
            type,
            startDate,
          );
          break;
        }

        const eventExpirationMs = Math.max(
          event.expiration_at_ms ?? 0,
          event.grace_period_expiration_at_ms ?? 0,
        );

        const currentUser = await this.userRepository.find({
          _id: userObjectId,
        });
        const userExpirationMs = currentUser?.subscription?.end
          ? new Date(currentUser.subscription.end).getTime()
          : 0;

        if (userExpirationMs > eventExpirationMs) {
          break;
        }

        await this.downgradeToFree(userObjectId);
        break;
      }

      default:
        break;
    }
  }
}
