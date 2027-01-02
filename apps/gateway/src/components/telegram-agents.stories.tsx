import { within } from "@testing-library/dom";
import { page } from "../catalog/page";
import { botId, connectedAgentsScenario } from "../catalog/telegram";
import { childId, managed } from "../catalog/telegram-management";
import { telegramBotLink } from "../navigation";

export default { title: "Pages/Telegram/Agents" };

export const Connected = page({
  route: telegramBotLink(botId, "agents"),
  data: connectedAgentsScenario,
});

export const Empty = page({
  route: telegramBotLink(childId, "agents"),
  data: () => managed("unavailable"),
  async prepare() {
    await within(document.body).findByRole("link", { name: "Choose an agent" });
  },
});
