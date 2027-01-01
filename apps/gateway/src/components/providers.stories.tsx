import { within } from "@testing-library/dom";
import { catalog } from "../catalog/providers";
import { page } from "../catalog/page";
export default { title: "Pages/Providers" };
const route = "#/providers";
const data = () => ({ responses: catalog() });
export const Empty = page({ route, data: () => ({ responses: catalog(true) }) });
export const Populated = page({ route, data });
function opened(name: string, conflict = false) {
  return page({
    route,
    data,
    async prepare() {
      const view = within(document.body);
      (await view.findAllByRole("button", { name }))[0].click();
      const dialog = within(await view.findByRole("dialog"));
      if (conflict) {
        dialog.getByText("Remove key").click();
        await dialog.findByRole("alert");
      }
    },
  });
}
export const Add = opened("Add provider");
export const MaskedHeaders = opened("Edit provider");
export const KeyRotation = opened("Edit key Work");
export const AssignedKey = opened("Remove key Work", true);
