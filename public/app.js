const WISP_URL = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/wisp/`;
const SEARCH_URL = "https://duckduckgo.com/?q=%s";

const ENGINE_ORDER = ["scramjet", "ultraviolet", "stomp"];

const ENGINE_INFO = {
	scramjet: {
		name: "Scramjet",
		number: "01",
		desc: "A modern interception proxy with a Rust rewriter compiled to WebAssembly. Built for JavaScript-heavy sites.",
		rewriter: "Rust → WebAssembly",
		transport: "libcurl + Wisp",
		best: "Complex apps",
		foot: "Recommended default",
	},
	ultraviolet: {
		name: "Ultraviolet",
		number: "02",
		desc: "The classic service-worker proxy. A light JavaScript rewriter kept here for compatibility with simpler sites.",
		rewriter: "JavaScript",
		transport: "Epoxy + Wisp",
		best: "Simple sites",
		foot: "Legacy engine",
	},
	stomp: {
		name: "Stomp",
		number: "03",
		desc: "A browser-grade proxy engine. It rewrites pages in a service worker and keeps each site inside its own frame with its own history.",
		rewriter: "WASM + JavaScript",
		transport: "Epoxy + Wisp",
		best: "Everyday browsing",
		foot: "Sandboxed frame engine",
	},
};

// Scramjet paths on this server.
const SCRAMJET_CONFIG = {
	prefix: "/~/sj/",
	scramjetPath: "/scram/scramjet.js",
	injectPath: "/controller/controller.inject.js",
	wasmPath: "/scram/scramjet.wasm",
};

const $ = (id) => document.getElementById(id);

const ui = {
	status: $("status"),
	statusText: $("status-text"),
	back: $("back"),
	forward: $("forward"),
	reload: $("reload"),
	home: $("home"),
	address: $("address"),
	addressForm: $("address-form"),
	searchForm: $("search-form"),
	searchInput: $("search-input"),
	homeView: $("home-view"),
	workspace: $("workspace"),
	loadingBar: $("loading-bar"),
	errorBanner: $("error-banner"),
	errorTitle: $("error-title"),
	errorMessage: $("error-message"),
	resourceNotice: $("resource-notice"),
	resourceNoticeText: $("resource-notice-text"),
	resourceNoticeDismiss: $("resource-notice-dismiss"),
	engineCard: document.querySelector(".engine-card"),
	engineNumber: $("engine-number"),
	engineTitle: $("engine-title"),
	engineDesc: $("engine-desc"),
	engineRewriter: $("spec-rewriter"),
	engineTransport: $("spec-transport"),
	engineBest: $("spec-best"),
	engineFoot: $("engine-foot"),
	tabs: [...document.querySelectorAll(".engine-tab")],
	panels: [...document.querySelectorAll(".engine-panel")],
};

function createEngineState(key) {
	const iframe = $(`frame-${key}`);
	const state = {
		key,
		iframe,
		ready: false,
		booting: null,
		error: null,
		failureType: null,
		failedResources: [],
		url: null,
		title: "",
		navigating: false,
		canGoBack: null,
		canGoForward: null,
		controller: null,
		frame: null,
		connection: null,
	};
	iframe.addEventListener("load", () => onFrameLoad(state));
	iframe.addEventListener("error", () => onFrameError(state));
	return state;
}

const engines = Object.fromEntries(ENGINE_ORDER.map((key) => [key, createEngineState(key)]));
let activeEngine = "scramjet";

/* ---------- Small UI helpers ---------- */

function setStatus(kind, text) {
	ui.status.dataset.state = kind;
	ui.statusText.textContent = text;
}

function setLoading(isLoading) {
	const state = engines[activeEngine];
	state.navigating = isLoading;
	ui.loadingBar.hidden = !isLoading;
	ui.workspace.classList.toggle("is-loading", isLoading);
}

function finishLoading() {
	ui.loadingBar.hidden = true;
	ui.workspace.classList.remove("is-loading");
}

function hideError() {
	ui.errorBanner.hidden = true;
}

function showError(key, error) {
	const name = ENGINE_INFO[key].name;
	const message = error instanceof Error ? error.message : String(error || "Unknown error");
	const state = engines[key];
	const type = state?.failureType || "engine";
	const label =
		type === "engine"
			? `${name} could not start.`
			: type === "site"
				? `${name} could not load this site.`
				: `${name} hit a problem.`;
	ui.errorTitle.textContent = label;
	ui.errorMessage.textContent = `${message} Check the server log, then try again.`;
	ui.errorBanner.hidden = false;
}

function onFrameError(state) {
	state.failureType = "site";
	state.error = new Error("The page failed to load in the frame.");
	if (state.key === activeEngine) {
		showError(state.key, state.error);
		syncUI();
	}
}

function clearFailures(state) {
	state.failedResources = [];
	state.failureType = null;
	updateResourceNotice();
}

function updateResourceNotice() {
	const state = engines[activeEngine];
	const failed = state?.failedResources || [];
	if (!failed.length) {
		ui.resourceNotice.hidden = true;
		return;
	}
	const count = failed.length;
	ui.resourceNoticeText.textContent = `${count} resource${count === 1 ? "" : "s"} failed to load on this page.`;
	ui.resourceNotice.hidden = false;
}

function hostOf(url) {
	try {
		return new URL(url).hostname.replace(/^www\./, "") || url;
	} catch {
		return url;
	}
}

function showHome() {
	ui.homeView.hidden = false;
	ui.workspace.hidden = true;
	ui.loadingBar.hidden = true;
}

function showWorkspace(key) {
	ui.homeView.hidden = true;
	ui.workspace.hidden = false;
	for (const panel of ui.panels) {
		panel.hidden = panel.dataset.panel !== key;
	}
}

function updateCard(key, animate = false) {
	const info = ENGINE_INFO[key];
	ui.engineNumber.textContent = info.number;
	ui.engineTitle.textContent = info.name;
	ui.engineDesc.textContent = info.desc;
	ui.engineRewriter.textContent = info.rewriter;
	ui.engineTransport.textContent = info.transport;
	ui.engineBest.textContent = info.best;
	ui.engineFoot.textContent = info.foot;

	if (animate) {
		ui.engineCard.classList.remove("is-swapping");
		// Restart the small text transition.
		void ui.engineCard.offsetWidth;
		ui.engineCard.classList.add("is-swapping");
	}
}

function syncUI() {
	const state = engines[activeEngine];

	if (!ui.address.matches(":focus")) {
		ui.address.value = ui.workspace.hidden ? "" : state.url || "";
	}

	const hasPage = Boolean(state.url) && !ui.workspace.hidden;
	ui.back.disabled = !hasPage || state.canGoBack === false;
	ui.forward.disabled = !hasPage || state.canGoForward === false;
	ui.reload.disabled = !hasPage;

	if (!ui.workspace.hidden) {
		document.title = `${state.title || hostOf(state.url || "")} — Detour`;
	} else {
		document.title = "Detour — a web relay with three engines";
	}

	if (state.error) {
		setStatus("error", `${ENGINE_INFO[activeEngine].name} failed`);
	} else if (state.navigating) {
		setStatus("loading", `Starting ${ENGINE_INFO[activeEngine].name}`);
	} else if (state.ready) {
		setStatus("ready", `${ENGINE_INFO[activeEngine].name} ready`);
	} else {
		setStatus("idle", "Standby");
	}
}

/* ---------- URL handling ---------- */

function toUrl(input) {
	const text = String(input || "").trim();
	if (!text) return null;

	if (/^https?:\/\//i.test(text)) {
		try {
			return new URL(text).href;
		} catch {
			return null;
		}
	}

	const isLocal = /^localhost(:\d+)?([/?#].*)?$/i.test(text);
	const isIp = /^\d{1,3}(\.\d{1,3}){3}(:\d+)?([/?#].*)?$/.test(text);
	const isDomain = /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?([/?#].*)?$/i.test(text);

	if (isLocal || isIp || isDomain) {
		try {
			return new URL(`${isLocal || isIp ? "http" : "https"}://${text}`).href;
		} catch {
			// Fall through to search.
		}
	}

	return SEARCH_URL.replace("%s", encodeURIComponent(text));
}

function decodeUltravioletUrl(href) {
	try {
		const config = globalThis.__uv$config;
		const url = new URL(href);
		const prefix = new URL(config.prefix, location.origin).pathname;
		if (url.origin !== location.origin || !url.pathname.startsWith(prefix)) return null;
		const encoded = url.pathname.slice(prefix.length);
		const decoded = config.decodeUrl(encoded);
		return /^https?:\/\//i.test(decoded) ? decoded : null;
	} catch {
		return null;
	}
}

/* ---------- Engine startup ---------- */

function waitForActive(registration) {
	if (registration.active) return Promise.resolve(registration);
	const worker = registration.installing || registration.waiting;
	if (!worker) return Promise.resolve(registration);

	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			reject(new Error("The Ultraviolet service worker took too long to activate."));
		}, 30000);

		worker.addEventListener("statechange", () => {
			if (worker.state === "activated") {
				clearTimeout(timer);
				resolve(registration);
			} else if (worker.state === "redundant") {
				clearTimeout(timer);
				reject(new Error("The Ultraviolet service worker became redundant."));
			}
		});
	});
}

async function bootScramjet(state) {
	const registration = await navigator.serviceWorker.register("/sw.js");
	await navigator.serviceWorker.ready;
	const serviceworker = navigator.serviceWorker.controller ?? registration.active;
	if (!serviceworker) throw new Error("The Scramjet service worker is not active.");

	const { Controller } = globalThis.$scramjetController;
	const transport = new globalThis.LibcurlTransport.LibcurlClient({ wisp: WISP_URL });
	const controller = new Controller({
		serviceworker,
		transport,
		config: SCRAMJET_CONFIG,
	});
	await controller.wait();

	const { HttpCachePlugin, UrlWatcherPlugin } = globalThis.$scramjetUtils;
	const watcher = new UrlWatcherPlugin((url) => {
		if (typeof url === "string" && /^https?:\/\//i.test(url)) {
			onEngineUrlChange("scramjet", url);
		}
	});
	const frame = controller.createFrame(state.iframe, {
		plugins: [new HttpCachePlugin(), watcher],
	});

	state.controller = controller;
	state.frame = frame;
}

async function bootUltraviolet(state) {
	const registration = await navigator.serviceWorker.register("/uv/sw.js", {
		scope: "/uv/",
	});
	await waitForActive(registration);

	const connection = new globalThis.BareMux.BareMuxConnection("/baremux/worker.js");
	if ((await connection.getTransport()) !== "/epoxy/index.mjs") {
		await connection.setTransport("/epoxy/index.mjs", [{ wisp: WISP_URL }]);
	}
	state.connection = connection;
}

async function bootStomp(state) {
	const { StompController } = await import("/stomp/controller.mjs");
	const registration = StompController.register("/stomp/");

	const controller = new StompController({
		serviceworker: registration,
		transport: {
			module: "/stomp-epoxy/index.mjs",
			options: [{ wisp: WISP_URL }],
		},
		directory: "/stomp/",
		codec: "xor",
		renderMode: "iframe",
		cache: true,
		adblock: false,
		onOpen(url) {
			if (typeof url === "string" && /^https?:\/\//i.test(url)) {
				if (activeEngine !== "stomp") selectEngine("stomp");
				navigate(url);
			}
		},
		onNavigate(info, frame) {
			if (frame === state.frame) onStompNavigate(state, info);
		},
	});

	await controller.wait(30000);
	const frame = controller.createFrame(state.iframe);
	frame.addEventListener("navigate", (event) => {
		onStompNavigate(state, event.detail);
	});

	state.controller = controller;
	state.frame = frame;
}

const booters = {
	scramjet: bootScramjet,
	ultraviolet: bootUltraviolet,
	stomp: bootStomp,
};

function ensureBooted(key) {
	const state = engines[key];
	if (state.ready) return Promise.resolve();
	if (!state.booting) {
		state.booting = booters[key](state)
			.then(() => {
				state.ready = true;
				state.error = null;
				if (key === activeEngine) syncUI();
			})
			.catch((error) => {
				state.booting = null;
				state.error = error;
				state.failureType = "engine";
				throw error;
			});
	}
	return state.booting;
}

/* ---------- Navigation ---------- */

function onStompNavigate(state, info) {
	if (!info) return;
	if (typeof info.url === "string" && /^https?:\/\//i.test(info.url)) {
		state.url = info.url;
	}
	if (typeof info.title === "string") state.title = info.title;
	if (info.canGoBack !== undefined) state.canGoBack = info.canGoBack;
	if (info.canGoForward !== undefined) state.canGoForward = info.canGoForward;
	onEngineUrlChange(state.key, state.url, state.title);
}

function onEngineUrlChange(key, url, title = "") {
	const state = engines[key];
	if (typeof url === "string" && /^https?:\/\//i.test(url)) state.url = url;
	if (title) state.title = title;
	state.navigating = false;
	if (state.error) state.error = null;
	if (key === activeEngine) {
		finishLoading();
		syncUI();
	}
}

function onFrameLoad(state) {
	if (!state.url) return;
	state.navigating = false;

	try {
		const win = state.iframe.contentWindow;
		if (win) {
			if (state.key === "ultraviolet") {
				const decoded = decodeUltravioletUrl(win.location.href);
				if (decoded) state.url = decoded;
			}
			try {
				if (win.document?.title) state.title = win.document.title;
			} catch {
				// Some engines isolate the document; navigate events still update the title.
			}
		}
	} catch {
		// Ignore and keep the last known address.
	}

	if (state.key === activeEngine) {
		finishLoading();
		syncUI();
	}
}

async function goEngine(key, url) {
	const state = engines[key];
	if (key === "scramjet") {
		state.url = url;
		state.title = "";
		state.canGoBack = null;
		state.canGoForward = null;
		state.frame.go(url);
	} else if (key === "ultraviolet") {
		const config = globalThis.__uv$config;
		state.url = url;
		state.title = "";
		state.canGoBack = null;
		state.canGoForward = null;
		state.iframe.src = config.prefix + config.encodeUrl(url);
	} else {
		state.url = url;
		state.title = "";
		state.canGoBack = null;
		state.canGoForward = null;
		state.frame.go(url).catch((error) => {
			state.navigating = false;
			state.error = error;
			if (key === activeEngine) {
				finishLoading();
				syncUI();
			}
		});
	}
}

async function navigate(input) {
	const url = toUrl(input);
	if (!url) return;

	const key = activeEngine;
	const state = engines[key];
	const previousUrl = state.error ? null : state.url;

	state.error = null;
	state.failureType = null;
	clearFailures(state);
	hideError();
	showWorkspace(key);
	ui.address.blur();
	ui.searchInput.blur();
	state.url = url;
	state.title = "";
	state.navigating = true;
	setLoading(true);
	setStatus("loading", `Starting ${ENGINE_INFO[key].name}`);
	syncUI();

	try {
		await ensureBooted(key);
		await goEngine(key, url);
		if (key === activeEngine) {
			setStatus("ready", `${ENGINE_INFO[key].name} ready`);
			syncUI();
		}
	} catch (error) {
		console.error(`${ENGINE_INFO[key].name} failed:`, error);
		state.error = error;
		state.failureType = "site";
		state.url = previousUrl;
		state.navigating = false;
		finishLoading();

		if (previousUrl) {
			showWorkspace(key);
		} else {
			showHome();
		}
		showError(key, error);
		syncUI();
	}
}

function selectEngine(key, { focusTab = false } = {}) {
	if (!ENGINE_ORDER.includes(key)) return;
	activeEngine = key;

	for (const tab of ui.tabs) {
		const selected = tab.dataset.engine === key;
		tab.classList.toggle("is-active", selected);
		tab.setAttribute("aria-selected", String(selected));
		tab.tabIndex = selected ? 0 : -1;
		if (selected && focusTab) tab.focus();
	}

	updateCard(key, true);

	const state = engines[key];
	if (state.url) {
		showWorkspace(key);
		ui.loadingBar.hidden = !state.navigating;
		ui.workspace.classList.toggle("is-loading", state.navigating);
	} else {
		showHome();
	}
	syncUI();
	updateResourceNotice();
}

/* ---------- Toolbar actions ---------- */

async function goBack() {
	const state = engines[activeEngine];
	if (!state.url || !state.ready) return;

	if (activeEngine === "stomp") {
		setLoading(true);
		const moved = await state.frame.back();
		if (!moved) setLoading(false);
	} else if (activeEngine === "ultraviolet") {
		try {
			state.iframe.contentWindow.history.back();
		} catch {
			// Nothing to do.
		}
	} else {
		state.frame.back();
	}
}

async function goForward() {
	const state = engines[activeEngine];
	if (!state.url || !state.ready) return;

	if (activeEngine === "stomp") {
		setLoading(true);
		const moved = await state.frame.forward();
		if (!moved) setLoading(false);
	} else if (activeEngine === "ultraviolet") {
		try {
			state.iframe.contentWindow.history.forward();
		} catch {
			// Nothing to do.
		}
	} else {
		state.frame.forward();
	}
}

async function reloadPage() {
	const state = engines[activeEngine];
	if (!state.url || !state.ready) return;
	setLoading(true);

	if (activeEngine === "stomp") {
		try {
			await state.frame.reload();
		} catch (error) {
			console.error("Stomp reload failed:", error);
			setLoading(false);
		}
	} else if (activeEngine === "ultraviolet") {
		state.iframe.src = state.iframe.src;
	} else {
		state.frame.reload();
	}
}

/* ---------- Events ---------- */

ui.addressForm.addEventListener("submit", (event) => {
	event.preventDefault();
	const value = ui.address.value.trim();
	if (value) navigate(value);
});

ui.searchForm.addEventListener("submit", (event) => {
	event.preventDefault();
	const value = ui.searchInput.value.trim();
	if (value) navigate(value);
});

for (const button of document.querySelectorAll(".quick button")) {
	button.addEventListener("click", () => navigate(button.dataset.url));
}

for (const tab of ui.tabs) {
	tab.addEventListener("click", () => selectEngine(tab.dataset.engine));
	tab.addEventListener("keydown", (event) => {
		const index = ENGINE_ORDER.indexOf(tab.dataset.engine);
		let next = null;
		if (event.key === "ArrowRight") next = ENGINE_ORDER[(index + 1) % ENGINE_ORDER.length];
		if (event.key === "ArrowLeft") next = ENGINE_ORDER[(index - 1 + ENGINE_ORDER.length) % ENGINE_ORDER.length];
		if (event.key === "Home") next = ENGINE_ORDER[0];
		if (event.key === "End") next = ENGINE_ORDER[ENGINE_ORDER.length - 1];
		if (!next) return;
		event.preventDefault();
		selectEngine(next, { focusTab: true });
	});
}

$("brand").addEventListener("click", () => {
	finishLoading();
	showHome();
	syncUI();
});

ui.home.addEventListener("click", () => {
	finishLoading();
	showHome();
	syncUI();
});

ui.back.addEventListener("click", goBack);
ui.forward.addEventListener("click", goForward);
ui.reload.addEventListener("click", reloadPage);

ui.address.addEventListener("focus", () => ui.address.select());

window.addEventListener("error", (event) => {
	const target = event.target;
	if (!target || target === window) return;
	const src = target.src || target.href;
	if (!src) return;
	const state = engines[activeEngine];
	if (!state) return;
	state.failedResources.push({ tag: target.tagName, src });
	updateResourceNotice();
}, true);

ui.resourceNoticeDismiss.addEventListener("click", () => {
	const state = engines[activeEngine];
	if (state) state.failedResources = [];
	updateResourceNotice();
});

updateCard(activeEngine);
syncUI();
updateResourceNotice();
