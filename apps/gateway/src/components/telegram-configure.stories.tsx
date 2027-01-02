import { within } from "@testing-library/dom";
import { fixtureId } from "../catalog/fixtures";
import { page } from "../catalog/page";
import { botId, telegramScenario as data } from "../catalog/telegram";
import { childId, managed, switchReview, tree } from "../catalog/telegram-management";
import { telegramBotLink } from "../navigation";

export default { title: "Pages/Telegram/Configure" };

const detail = telegramBotLink(botId);
const childDetail = telegramBotLink(childId);

export const ManualOnly = {
  name: "Manual bot",
  ...page({ route: detail, data: () => managed("manual") }),
};

export const Polling = page({ route: detail, data: () => managed("manual", "polling") });

export const Readiness = {
  name: "Readiness results",
  ...page({
    route: detail,
    data,
    async prepare() {
      const view = within(document.body);
      (await view.findByRole("button", { name: "Check readiness" })).click();
      await view.findByText(/Polling starts/);
    },
  }),
};

export const ManagementEnabled = {
  name: "Management enabled",
  ...page({ route: detail, data: () => managed("linked") }),
};

export const ManagementDisabled = {
  name: "Management disabled",
  ...page({
    route: detail,
    data() {
      const scenario = managed("manual");
      scenario.responses!.getBotManagement!().accounts[0].revision++;
      return scenario;
    },
  }),
};

export const NestedManager = {
  name: "Nested manager",
  ...page({ route: telegramBotLink(fixtureId(33)), data: tree }),
};

export const ChangedUser = {
  name: "Telegram user changed",
  ...page({ route: childDetail, data: () => managed("changed") }),
};

export const TokenSynchronized = {
  name: "Token synchronized",
  ...page({
    route: childDetail,
    data: () => managed("synchronized"),
  }),
};

export const Connecting = page({ route: detail, data: () => managed("manual", "connecting") });

export const ManagementPending = {
  name: "Saving management mode",
  ...switchReview("setManagementMode", "pending"),
};

export const PollingError = {
  name: "Polling error",
  ...page({ route: detail, data: () => managed("manual", "error") }),
};

export const ManagerError = {
  name: "Manager error",
  ...page({ route: detail, data: () => managed("error") }),
};

export const UnavailableManager = {
  name: "Manager unavailable",
  ...page({ route: childDetail, data: () => managed("unavailable") }),
};

export const ManagementSaveFailed = {
  name: "Management save failed",
  ...switchReview("setManagementMode", "failed"),
};

export const SummaryFailed = {
  name: "Management summary failed",
  ...page({
    route: childDetail,
    data() {
      const scenario = managed("linked");
      const read = scenario.responses!.getBotManagement!;
      let failed = false;
      scenario.responses!.getBotManagement = () => {
        if (!failed) {
          failed = true;
          throw Error("Management summary unavailable");
        }
        return read();
      };
      return scenario;
    },
  }),
};

export const TokenSyncFailed = {
  name: "Token synchronization failed",
  ...page({
    route: childDetail,
    data: () => managed("failedSync"),
  }),
};
