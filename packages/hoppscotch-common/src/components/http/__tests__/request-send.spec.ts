/* eslint-disable vue/one-component-per-file */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TestContainer } from "dioc/testing"
import { diocPlugin } from "dioc/vue"
import { createApp, defineComponent, h, nextTick, ref, type App } from "vue"

// Each send hands back its own response stream, so a test can decide which
// request answers first.
const runner = vi.hoisted(() => ({
  runs: [] as { stream: any; cancel: ReturnType<typeof vi.fn> }[],
}))
vi.mock("~/helpers/RequestRunner", async () => {
  const { Subject } = await import("rxjs")
  const E = await import("fp-ts/Either")
  return {
    runRESTRequest$: vi.fn(() => {
      const stream = new Subject()
      const cancel = vi.fn()
      runner.runs.push({ stream, cancel })
      return [cancel, Promise.resolve(E.right(stream))]
    }),
  }
})

// Variable highlighting in the URL field isn't involved in key handling, and
// its raw SVG icon imports don't load under vitest.
vi.mock("~/helpers/editor/extensions/HoppEnvironment", () => ({
  HoppReactiveEnvPlugin: class {
    extension = []
  },
}))
vi.mock("~/helpers/editor/extensions/HoppPredefinedVariables", () => ({
  HoppPredefinedVariablesPlugin: class {
    extension = []
  },
}))

vi.mock("@composables/i18n", () => ({ useI18n: () => (key: string) => key }))
vi.mock("~/composables/i18n", () => ({
  useI18n: () => (key: string) => key,
}))
vi.mock("@composables/toast", () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn() }),
}))
vi.mock("@composables/settings", async () => {
  const { ref } = await import("vue")
  return { useSetting: () => ref(false) }
})
vi.mock("~/platform", async () => {
  const { BehaviorSubject } = await import("rxjs")
  return {
    platform: {
      auth: {
        getCurrentUserStream: () => new BehaviorSubject(null),
        getCurrentUser: () => null,
      },
      analytics: { logEvent: () => {} },
      ui: {},
    },
  }
})
vi.mock("~/helpers/backend/GQLClient", () => ({ runMutation: vi.fn() }))
vi.mock("~/newstore/collections", () => ({ editRESTRequest: vi.fn() }))
vi.mock("~/newstore/history", async () => {
  const { BehaviorSubject } = await import("rxjs")
  return { restHistory$: new BehaviorSubject([]) }
})
vi.mock("~/helpers/handleTokenValidation", () => ({
  handleTokenValidation: vi.fn(async () => true),
}))

import HttpRequest from "~/components/http/Request.vue"
import SmartEnvInput from "~/components/smart/EnvInput.vue"
import { invokeAction } from "~/helpers/actions"
import { hookKeybindingsListener } from "~/helpers/keybindings"
import { runRESTRequest$ } from "~/helpers/RequestRunner"
import { getDefaultRESTRequest } from "~/helpers/rest/default"
import { InspectionService } from "~/services/inspection"
import { KernelInterceptorService } from "~/services/kernel-interceptor.service"
import { WorkspaceTabsService } from "~/services/tab/workspace-tabs"
import { WorkspaceService } from "~/services/workspace.service"

const flush = async () => {
  for (let i = 0; i < 5; i++) {
    await new Promise((r) => setTimeout(r, 0))
    await nextTick()
  }
}

const Stub = defineComponent({
  setup:
    (_, { slots }) =>
    () =>
      h("div", slots.default?.()),
})

const successResponse = (body: string) => ({
  type: "success",
  headers: [],
  body: new TextEncoder().encode(body).buffer,
  statusCode: 200,
  meta: { responseSize: body.length, responseDuration: 1 },
  req: getDefaultRESTRequest(),
})

describe("HttpRequest: sending from the URL field", () => {
  let app: App | null = null
  let host: HTMLElement
  let tab: ReturnType<typeof ref<any>>

  const mount = () => {
    const container = new TestContainer()
    container.bindMock(WorkspaceTabsService, {
      currentTabID: ref("tab-1") as any,
      getActiveTabs: () => ref([{ id: "tab-1" }]) as any,
      currentActiveTab: ref({ id: "tab-1", document: {} }) as any,
    })
    container.bindMock(InspectionService, {
      getResultViewFor: () => ref([]) as any,
    })
    container.bindMock(WorkspaceService, {
      currentWorkspace: ref({ type: "personal" }) as any,
    })
    container.bindMock(KernelInterceptorService, {
      current: ref({ id: "browser" }) as any,
    })

    tab = ref({
      id: "tab-1",
      document: {
        type: "request",
        request: {
          ...getDefaultRESTRequest(),
          endpoint: "https://example.com",
        },
        response: null,
        testResults: null,
        isDirty: false,
        optionTabPreference: "params",
      },
    })

    // Mirrors the app root: the global keybinding listener plus the request bar.
    const Root = defineComponent({
      setup() {
        hookKeybindingsListener()
        return () =>
          h(HttpRequest, {
            modelValue: tab.value,
            "onUpdate:modelValue": (v: any) => (tab.value = v),
          })
      },
    })

    app = createApp(Root)
    app.use(diocPlugin, { container })
    app.directive("tippy", {})
    app.component("SmartEnvInput", SmartEnvInput)
    for (const name of [
      "tippy",
      "HoppButtonPrimary",
      "HoppButtonSecondary",
      "HoppSmartItem",
      "HoppSmartCheckbox",
      "AppInspection",
      "HttpImportCurl",
      "HttpCodegenModal",
      "CollectionsSaveRequest",
    ])
      app.component(name, Stub)

    host = document.createElement("div")
    document.body.appendChild(host)
    app.mount(host)
  }

  // The keystroke goes to CodeMirror's editable element, like a real key press
  // in the URL field, so it passes through the global capture-phase listener
  // first and then the URL field's own handler.
  const pressEnter = (init: KeyboardEventInit = {}) => {
    const target = host.querySelector(".cm-content") as HTMLElement
    expect(target).not.toBeNull()
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        bubbles: true,
        cancelable: true,
        ...init,
      })
    )
  }

  beforeEach(() => {
    runner.runs = []
    vi.mocked(runRESTRequest$).mockClear()
  })

  afterEach(() => {
    app?.unmount()
    app = null
    host?.remove()
  })

  it("sends exactly one request for Enter", async () => {
    mount()
    await flush()

    pressEnter()
    await flush()

    expect(runRESTRequest$).toHaveBeenCalledTimes(1)
  })

  it("sends exactly one request for Ctrl+Enter", async () => {
    mount()
    await flush()

    pressEnter({ ctrlKey: true })
    await flush()

    expect(runRESTRequest$).toHaveBeenCalledTimes(1)
  })

  it("does not send a second request for Enter while one is in flight", async () => {
    mount()
    await flush()

    pressEnter()
    await flush()
    pressEnter()
    await flush()

    expect(runRESTRequest$).toHaveBeenCalledTimes(1)
  })

  it("does not let a previous request's response overwrite the new one", async () => {
    mount()
    await flush()

    // Send, cancel, send again via the send/cancel action (what Ctrl+Enter and
    // the Send button trigger). Going through the action rather than key
    // presses keeps this test about stale responses only. Cancelling doesn't
    // guarantee the old stream goes quiet, so its response can still arrive.
    invokeAction("request.send-cancel")
    await flush()
    invokeAction("request.send-cancel")
    await flush()
    invokeAction("request.send-cancel")
    await flush()

    expect(runner.runs).toHaveLength(2)
    const [first, second] = runner.runs

    // The new request answers first, then the old one arrives late.
    second.stream.next(successResponse("new"))
    await flush()
    first.stream.next(successResponse("old"))
    await flush()

    const response = tab.value.document.response
    expect(response?.type).toBe("success")
    expect(new TextDecoder().decode(response.body)).toBe("new")
  })
})
