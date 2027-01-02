import { page } from "../catalog/page";
import { telegramScenario as data } from "../catalog/telegram";
import { links } from "../navigation";

export default { title: "Pages/Telegram/Users & Groups" };

const directory = links["telegram-directory"].href;

export const Populated = page({ route: directory, data });

export const LoadFailed = {
  name: "Load failed",
  ...page({ route: directory, data: () => data(true) }),
};
