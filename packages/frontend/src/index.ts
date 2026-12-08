import { Classic } from "@caido/primevue";
import PrimeVue from "primevue/config";
import { createApp } from "vue";

import { SDKPlugin } from "./plugins/sdk";
import "./styles/index.css";
import type { FrontendSDK } from "./types";
import App from "./views/App.vue";

// This is the entry point for the frontend plugin
export const init = (sdk: FrontendSDK) => {
  const app = createApp(App);

  // Load the PrimeVue component library (unstyled, Caido "Classic" preset)
  app.use(PrimeVue, {
    unstyled: true,
    pt: Classic,
  });

  // Provide the FrontendSDK to every component
  app.use(SDKPlugin, sdk);

  // Create the root element for the app
  const root = document.createElement("div");
  Object.assign(root.style, {
    height: "100%",
    width: "100%",
  });
  root.id = `plugin--git-explorer`;

  app.mount(root);

  // Register the page and sidebar item
  sdk.navigation.addPage("/git-explorer", {
    body: root,
  });
  sdk.sidebar.registerItem("Git Explorer", "/git-explorer", {
    icon: "fas fa-code-branch",
  });
};
