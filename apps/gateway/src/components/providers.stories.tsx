import { within } from "@testing-library/dom";
import { catalog, studio } from "../catalog/providers";
import { page } from "../catalog/page";
export default { title: "Pages/Providers" };
const route = "#/providers";
const data = () => ({ responses: catalog() });
export const Empty = page({ route, data: () => ({ responses: catalog(true) }) });
export const Populated = page({ route, data });
export const MissingKey = page({
  route,
  data: () => ({
    responses: {
      listProviders: () => ({ providers: [studio] }),
      listProviderKeys: () => ({ keys: [] }),
    },
  }),
});
function opened(name: string, conflict = false) {
  return page({
    route,
    data,
    async prepare() {
      const view = within(document.body);
      (await view.findByRole("button", { name })).click();
      const dialog = within(await view.findByRole("dialog"));
      if (name === "Add provider" || name === "Edit provider Studio") {
        const add = await dialog.findByRole("button", { name: "Add header" });
        const rows = dialog.queryAllByRole("button", { name: /^Remove header / });
        if (
          rows.some((row) => !(row.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING))
        ) {
          throw Error("Add header must follow the header fields.");
        }
      }
      if (conflict) {
        dialog.getByText("Remove key").click();
        await dialog.findByRole("alert");
      }
    },
  });
}
export const Add = opened("Add provider");
export const MaskedHeaders = opened("Edit provider Studio");
export const AddKey = opened("Add key to Studio");
export const RemoveProvider = opened("Remove provider Studio");
export const KeyRotation = opened("Edit key Work");
export const AssignedKey = opened("Remove key Work", true);
