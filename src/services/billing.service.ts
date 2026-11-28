import type { User, UserRepository } from "@/models";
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

  private resolveExpirationMs(event: IRevenueCatEvent): number {
    const defaultExpirationMs = Date.now() + BillingService.THIRTY_DAYS_MS;
    const eventExpirationMs = event.expiration_at_ms ?? defaultExpirationMs;

    return Math.max(
      eventExpirationMs,
      event.grace_period_expiration_at_ms ?? 0,
    );
  }

  private getUserExpirationMs(user: User): number {
    return user.subscription?.end
      ? new Date(user.subscription.end).getTime()
      : 0;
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
  ): Promise<void> {
    const gracePeriodExpirationMs = event.grace_period_expiration_at_ms;
    if (!gracePeriodExpirationMs || gracePeriodExpirationMs <= Date.now()) {
      return;
    }

    const currentUser = await this.userRepository.find({ _id: userObjectId });
    const userExpirationMs = this.getUserExpirationMs(currentUser);
    if (gracePeriodExpirationMs <= userExpirationMs) {
      return;
    }

    const currentSubscription = currentUser.subscription;
    const subscriptionType =
      currentSubscription?.type && currentSubscription.type !== "FREE"
        ? currentSubscription.type
        : type;

    await this.userRepository.update(
      { _id: userObjectId },
      {
        premium: true,
        subscription: {
          start: currentSubscription?.start ?? new Date(event.purchased_at_ms),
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

    const expirationMs = this.resolveExpirationMs(event);
    const isMasterPlan = event.product_id === "vip_mestre:basic-vip-mestre";
    const plan: VipPlan = isMasterPlan ? "VIP_MESTRE" : "VIP_PRO";
    const type: VipType = isMasterPlan ? "MESTRE" : "PRO";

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
              start: new Date(event.purchased_at_ms),
              end: new Date(expirationMs),
              plan,
              type,
            },
          },
        );
        break;

      case "BILLING_ISSUE":
        await this.applyGracePeriod(userObjectId, event, plan, type);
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
          await this.applyGracePeriod(userObjectId, event, plan, type);
          break;
        }

        const currentUser = await this.userRepository.find({
          _id: userObjectId,
        });
        const userExpirationMs = this.getUserExpirationMs(currentUser);
        const latestExpirationMs = Math.max(expirationMs, userExpirationMs);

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
          await this.applyGracePeriod(userObjectId, event, plan, type);
          break;
        }

        const eventExpirationMs = Math.max(
          event.expiration_at_ms ?? 0,
          event.grace_period_expiration_at_ms ?? 0,
        );

        const currentUser = await this.userRepository.find({
          _id: userObjectId,
        });
        const userExpirationMs = this.getUserExpirationMs(currentUser);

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
