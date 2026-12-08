<script setup lang="ts">
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import {
  bracketMatching,
  defaultHighlightStyle,
  syntaxHighlighting,
} from "@codemirror/language";
import {
  highlightSelectionMatches,
  search,
  searchKeymap,
} from "@codemirror/search";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  EditorView,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from "vue";

/**
 * Read-only CodeMirror 6 source view: line numbers, syntax highlighting by
 * language, an in-file search panel (Ctrl/Cmd-F), and a word-wrap toggle. The
 * document is never editable — retrieved repository content is untrusted and is
 * only ever displayed, never executed. Content renders as text; CodeMirror does
 * not interpret it as HTML.
 */
const { text, language, wrap } = defineProps<{
  text: string;
  language: string;
  wrap: boolean;
}>();

const host = useTemplateRef<HTMLDivElement>("hostEl");
const wrapComp = new Compartment();
let view: EditorView | undefined;

function langExtension(id: string): Extension {
  switch (id) {
    case "javascript":
      return javascript({ typescript: true });
    case "json":
      return json();
    case "html":
      return html();
    case "css":
      return css();
    case "python":
      return python();
    case "markdown":
      return markdown();
    default:
      return [];
  }
}

function build(): void {
  if (!host.value) return;
  view?.destroy();
  view = new EditorView({
    parent: host.value,
    state: EditorState.create({
      doc: text,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        history(),
        bracketMatching(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        langExtension(language),
        search({ top: true }),
        highlightSelectionMatches(),
        keymap.of([...searchKeymap, ...defaultKeymap, ...historyKeymap]),
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        wrapComp.of(wrap ? EditorView.lineWrapping : []),
        EditorView.theme({
          "&": {
            height: "100%",
            backgroundColor: "transparent",
            fontSize: "12px",
          },
          ".cm-scroller": {
            overflow: "auto",
            fontFamily: "ui-monospace, SFMono-Regular, monospace",
          },
          ".cm-gutters": {
            backgroundColor: "transparent",
            border: "none",
            opacity: "0.55",
          },
          ".cm-activeLineGutter": { backgroundColor: "transparent" },
        }),
      ],
    }),
  });
}

onMounted(build);
// Rebuild on content/language change; reconfigure wrap in place (cheap).
watch(
  () => [text, language],
  () => build(),
);
watch(
  () => wrap,
  (w) =>
    view?.dispatch({
      effects: wrapComp.reconfigure(w ? EditorView.lineWrapping : []),
    }),
);
onBeforeUnmount(() => view?.destroy());
</script>

<template>
  <div ref="hostEl" class="h-full min-h-0 overflow-hidden" />
</template>
