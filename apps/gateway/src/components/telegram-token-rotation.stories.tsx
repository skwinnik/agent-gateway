import { within } from "@testing-library/dom";
import { page } from "../catalog/page";
import { botId } from "../catalog/telegram";
import { childId, managed } from "../catalog/telegram-management";
import { telegramBotLink } from "../navigation";

export default { title: "Pages/Telegram/Token rotation" };

const detail = telegramBotLink(botId);
const childDetail = telegramBotLink(childId);

async function openRotation() {
  const view = within(document.body);
  (await view.findByRole("button", { name: "Rotate token" })).click();
  return within(await view.findByRole("dialog", { name: "Rotate token" }));
}

export const Confirmation = page({
  route: childDetail,
  data: () => managed("linked"),
  async prepare() {
    await openRotation();
  },
});

export const ChangeToken = {
  name: "Change token",
  ...page({
    route: detail,
    data: () => managed("manual"),
    async prepare() {
      const view = within(document.body);
      (await view.findByRole("button", { name: "Change" })).click();
      await view.findByRole("dialog", { name: "Change token" });
    },
  }),
};

export const Rotating = page({
  route: childDetail,
  data: () => ({ ...managed("linked"), pending: "rotateManagedToken" }),
  async prepare() {
    const dialog = await openRotation();
    dialog.getByRole("button", { name: "Confirm" }).click();
    await dialog.findByText("Rotating…");
  },
});

export const Unconfirmed = page({
  route: childDetail,
  data: () => managed("uncertain"),
  async prepare() {
    const dialog = await openRotation();
    dialog.getByRole("button", { name: "Confirm" }).click();
    await within(document.body).findByText(/Rotation unconfirmed/);
  },
});
