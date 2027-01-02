import { within } from "@testing-library/dom";
import { page } from "../catalog/page";
import { managed, tree } from "../catalog/telegram-management";
import { links } from "../navigation";

export default { title: "Pages/Telegram/Bot registration" };

const route = links.telegram.href;

async function openRequest() {
  const view = within(document.body);
  (await view.findByRole("button", { name: /Open request for @developer_bot/ })).click();
  await view.findByText(/Requested @/);
}

export const Pending = page({ route, data: () => managed("waiting") });

export const ReadyForReview = {
  name: "Ready for review",
  ...page({ route, data: () => managed("matched") }),
};

export const ReviewRegistration = {
  name: "Review registration",
  ...page({
    route,
    data: () => managed("matched"),
    prepare: openRequest,
  }),
};

export const Expired = page({ route, data: () => managed("expired"), prepare: openRequest });

export const ManagerUnavailable = {
  name: "Manager unavailable during review",
  ...page({
    route,
    data() {
      const scenario = tree();
      const manager = scenario.responses!.getBotManagement!().accounts[0];
      manager.status = "error";
      manager.diagnostic = "Polling conflict. Stop the other consumer.";
      return scenario;
    },
    prepare: openRequest,
  }),
};

export const RequestLoadFailed = {
  name: "Request load failed",
  ...page({
    route,
    data() {
      const scenario = tree();
      const read = scenario.responses!.getManagedRequest!;
      let failed = false;
      scenario.responses!.getManagedRequest = (...args) => {
        if (!failed) {
          failed = true;
          throw new Error("Request unavailable");
        }
        return read(...args);
      };
      return scenario;
    },
    async prepare() {
      await within(document.body).findByRole("button", { name: "Retry" });
    },
  }),
};
