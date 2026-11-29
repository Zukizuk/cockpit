// Cockpit.app on a Mac: Cockpit in a window of its own, with "Cockpit" in the menu bar and the Dock, drawn by the Mac's
// own web view (WebKit, as in Safari). No browser needed. make-app.sh builds it with the Mac's Swift compiler.
//
// It starts the server the way the Windows launcher does (start.sh: the server in the background if it isn't running),
// waits until it answers, then shows the board. Closing the window only hides it, so the board keeps answering
// Claude's calls; the Dock icon or ⌘N shows it again, and Quit (⌘Q) closes it for good. The server keeps running.
// (On macOS 13 WebKit may still slow a hidden board down; from macOS 14 it's told not to.)
//
// Info.plist says where start.sh is (CockpitStart, a path inside the app unless it starts with /) and, for a clone,
// the Node to start it with (CockpitNode). COCKPIT_PORT works as everywhere else.
//
// The board shows pages that aren't Cockpit's (link previews, pages Claude makes) in frames of their own. Those can't
// open the file picker, and open a browser tab only when a link in them is clicked; their alerts say where they're from.
import AppKit
import WebKit

let info = Bundle.main.infoDictionary ?? [:]
let port = ProcessInfo.processInfo.environment["COCKPIT_PORT"].flatMap { Int($0) }.flatMap { (1...65535).contains($0) ? $0 : nil } ?? 4790
let home = URL(string: "http://127.0.0.1:\(port)/")!

/// Whether Cockpit's server answers on its port (another program there doesn't count).
func serverUp() -> Bool {
  var request = URLRequest(url: home.appendingPathComponent("api/health"), timeoutInterval: 1)
  request.cachePolicy = .reloadIgnoringLocalCacheData
  let done = DispatchSemaphore(value: 0)
  let answer = NSMutableString()
  URLSession.shared.dataTask(with: request) { data, _, _ in
    if let data, let text = String(data: data, encoding: .utf8) { answer.setString(text) }
    done.signal()
  }.resume()
  guard done.wait(timeout: .now() + 2) == .success else { return false }
  return answer.contains("\"app\":\"cockpit\"")
}

/// Runs start.sh; nil when it started the server (or found it running), else what it said went wrong.
func startServer() -> String? {
  guard let configured = info["CockpitStart"] as? String else { return "This copy of Cockpit doesn't say where its server is." }
  let script = configured.hasPrefix("/") ? configured : Bundle.main.bundleURL.appendingPathComponent(configured).path
  let run = Process()
  run.executableURL = URL(fileURLWithPath: "/bin/bash")
  run.arguments = [script]
  var env = ProcessInfo.processInfo.environment
  if let node = info["CockpitNode"] as? String, !node.isEmpty, env["COCKPIT_NODE"] == nil { env["COCKPIT_NODE"] = node }
  run.environment = env
  let errors = Pipe()
  run.standardError = errors
  run.standardOutput = FileHandle.nullDevice
  do { try run.run() } catch { return "Couldn't run \(script): \(error.localizedDescription)" }
  run.waitUntilExit()
  if run.terminationStatus == 0 { return nil }
  let said = String(data: errors.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?
    .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
  return said.isEmpty ? "Its server didn't start." : said
}

/// A quiet page in the window's colours while the board isn't there: starting, or waiting for the server again.
func notice(_ text: String) -> String {
  """
  <!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark">
  <body style="margin:0;height:100vh;display:grid;place-items:center;font:14px -apple-system,sans-serif;color:#888">
  \(text)</body>
  """
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
  var window: NSWindow!
  var web: WKWebView!
  /// When the page's process last stopped: twice in a short while is a crash, not a hiccup, and isn't reloaded again.
  var lastCrash = Date.distantPast
  var retrying = false

  func applicationDidFinishLaunching(_ note: Notification) {
    NSApp.mainMenu = makeMenu()
    makeWindow()
    web.loadHTMLString(notice("Starting Cockpit…"), baseURL: nil)
    // opened hidden (a login item set to Hide, or open -j): the board loads, and stays out of the way until asked for
    window.makeKeyAndOrderFront(nil)
    if !NSApp.isHidden { NSApp.activate(ignoringOtherApps: true) }
    DispatchQueue.global(qos: .userInitiated).async {
      let problem = self.bringUpServer()
      DispatchQueue.main.async {
        if let problem { self.fail(problem) } else { self.web.load(URLRequest(url: home)) }
      }
    }
  }

  /// nil once the server answers; else why it can't.
  func bringUpServer() -> String? {
    if serverUp() { return nil }
    if let problem = startServer() { return problem }
    for _ in 0..<60 {
      if serverUp() { return nil }
      Thread.sleep(forTimeInterval: 0.25)
    }
    // most often another program already uses Cockpit's port; the log says what happened
    let env = ProcessInfo.processInfo.environment
    let data = env["COCKPIT_DATA"] ?? ((env["COCKPIT_HOME"] ?? NSHomeDirectory()) + "/.cockpit")
    return "Another program may be using port \(port). The details are in \(data)/server.log"
  }

  func fail(_ problem: String) {
    let alert = NSAlert()
    alert.alertStyle = .warning
    alert.messageText = "Cockpit couldn’t start."
    alert.informativeText = problem
    alert.runModal()
    NSApp.terminate(nil)
  }

  func makeWindow() {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .default()
    config.preferences.isElementFullscreenEnabled = true
    // a board in the background keeps working: Claude's calls are answered by the page, and WebKit would otherwise
    // slow or suspend a page whose window is hidden or behind others
    if #available(macOS 14.0, *) { config.preferences.inactiveSchedulingPolicy = .none }

    web = WKWebView(frame: .zero, configuration: config)
    web.navigationDelegate = self
    web.uiDelegate = self
    web.allowsBackForwardNavigationGestures = false

    window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1280, height: 820),
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered, defer: false)
    window.title = "Cockpit"
    window.tabbingMode = .disallowed
    window.isReleasedWhenClosed = false
    window.delegate = self
    window.contentView = web
    window.minSize = NSSize(width: 480, height: 360)
    window.center()
    window.setFrameAutosaveName("Cockpit") // opens where it was last left
  }

  // Closing hides the window: the board stays open, so Claude can still use it.
  func windowShouldClose(_ sender: NSWindow) -> Bool {
    sender.orderOut(nil)
    return false
  }

  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
    showBoard(nil)
    return true
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

  @objc func showBoard(_ sender: Any?) {
    if window.isMiniaturized { window.deminiaturize(nil) }
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }

  @objc func reloadBoard(_ sender: Any?) { web.load(URLRequest(url: home)) }

  // The server didn't answer (it's restarting, say): a word instead of a blank window, and the board once it's back.
  func waitForServer() {
    if retrying { return }
    retrying = true
    web.loadHTMLString(notice("Cockpit’s server isn’t answering. Trying again…"), baseURL: nil)
    DispatchQueue.global(qos: .utility).async {
      // (a moment's pause even when it answers at once: a board that keeps failing to load isn't reloaded in a spin)
      repeat { Thread.sleep(forTimeInterval: 2) } while !serverUp()
      DispatchQueue.main.async {
        self.retrying = false
        self.web.load(URLRequest(url: home))
      }
    }
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    if (error as NSError).code != NSURLErrorCancelled { waitForServer() }
  }

  /// Cockpit's own address: the only one the window itself shows.
  func ours(_ url: URL) -> Bool {
    url.scheme == "http" && url.host == "127.0.0.1" && (url.port ?? 80) == port
  }

  /// A link a person clicked, or Cockpit's own page asking (it opens links for the board): either may open a browser tab.
  func asked(_ action: WKNavigationAction) -> Bool {
    if action.navigationType == .linkActivated { return true }
    let source: WKFrameInfo? = action.sourceFrame
    return source.map(fromBoard) ?? false
  }

  /// Cockpit's own page, not one shown on the board (a frame whose address isn't known isn't taken for it).
  func fromBoard(_ frame: WKFrameInfo) -> Bool { frame.isMainFrame && (frame.request.url.map(ours) ?? false) }

  func openOutside(_ url: URL, for action: WKNavigationAction) {
    if ["http", "https", "mailto"].contains(url.scheme ?? ""), asked(action) { NSWorkspace.shared.open(url) }
  }

  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
               decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    guard let url = action.request.url else { return decisionHandler(.cancel) }
    if action.targetFrame?.isMainFrame == false {
      // cards show pages and files in frames of their own: web pages only
      return decisionHandler(["http", "https", "about", "blob", "data"].contains(url.scheme ?? "") ? .allow : .cancel)
    }
    if ours(url) || url.absoluteString == "about:blank" { return decisionHandler(.allow) }
    openOutside(url, for: action)
    decisionHandler(.cancel)
  }

  // A link that asks for a new window (target=_blank, window.open) opens in the default browser.
  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
               for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    if let url = action.request.url { openOutside(url, for: action) }
    return nil
  }

  // If the page's process stops (it ran out of memory, say), the board comes back instead of a blank window, once.
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    let again = Date().timeIntervalSince(lastCrash) < 30
    lastCrash = Date()
    if again {
      webView.loadHTMLString(notice("Cockpit’s page stopped twice. View › Reload to try again."), baseURL: nil)
    } else {
      webView.load(URLRequest(url: home))
    }
  }

  /// An alert from a page on the board rather than Cockpit's own says so. None is shown while the window is hidden
  /// (it would wait there unseen, and hold up the page).
  func dialog(_ text: String, from frame: WKFrameInfo) -> NSAlert? {
    guard window.isVisible else { return nil }
    let alert = NSAlert()
    if fromBoard(frame) {
      alert.messageText = text
    } else {
      alert.messageText = "A page on your board says:"
      alert.informativeText = text
    }
    return alert
  }

  func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
    guard let alert = dialog(message, from: frame) else { return completionHandler() }
    alert.beginSheetModal(for: window) { _ in completionHandler() }
  }

  func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
    guard let alert = dialog(message, from: frame) else { return completionHandler(false) }
    alert.addButton(withTitle: "OK")
    alert.addButton(withTitle: "Cancel")
    alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) }
  }

  func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
    guard let alert = dialog(prompt, from: frame) else { return completionHandler(nil) }
    let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
    field.stringValue = defaultText ?? ""
    alert.accessoryView = field
    alert.window.initialFirstResponder = field
    alert.addButton(withTitle: "OK")
    alert.addButton(withTitle: "Cancel")
    alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn ? field.stringValue : nil) }
  }

  // Only Cockpit's own page may ask for files; a page shown on the board can't.
  func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
               initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
    guard fromBoard(frame), window.isVisible else { return completionHandler(nil) }
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.canChooseDirectories = parameters.allowsDirectories
    panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
  }

  func makeMenu() -> NSMenu {
    let bar = NSMenu()
    func menu(_ title: String, _ items: [NSMenuItem]) {
      let holder = NSMenuItem()
      let sub = NSMenu(title: title)
      items.forEach(sub.addItem)
      holder.submenu = sub
      bar.addItem(holder)
    }
    func item(_ title: String, _ action: Selector?, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
      let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
      i.keyEquivalentModifierMask = mods
      return i
    }
    menu("Cockpit", [
      item("About Cockpit", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
      .separator(),
      item("Hide Cockpit", #selector(NSApplication.hide(_:)), "h"),
      item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
      item("Show All", #selector(NSApplication.unhideAllApplications(_:))),
      .separator(),
      item("Quit Cockpit", #selector(NSApplication.terminate(_:)), "q"),
    ])
    // the board's own shortcuts (⌘Z on the board, ⌘K, ⌘+) reach the page first; these act in text fields
    menu("Edit", [
      item("Undo", Selector(("undo:")), "z"),
      item("Redo", Selector(("redo:")), "z", [.command, .shift]),
      .separator(),
      item("Cut", #selector(NSText.cut(_:)), "x"),
      item("Copy", #selector(NSText.copy(_:)), "c"),
      item("Paste", #selector(NSText.paste(_:)), "v"),
      item("Select All", #selector(NSText.selectAll(_:)), "a"),
    ])
    menu("View", [
      item("Reload", #selector(reloadBoard(_:)), "r"),
      .separator(),
      item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
    ])
    let windowMenu = NSMenu(title: "Window")
    [
      item("Cockpit", #selector(showBoard(_:)), "n"),
      .separator(),
      item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
      item("Zoom", #selector(NSWindow.performZoom(_:))),
      item("Close", #selector(NSWindow.performClose(_:)), "w"),
    ].forEach(windowMenu.addItem)
    let windowHolder = NSMenuItem()
    windowHolder.submenu = windowMenu
    bar.addItem(windowHolder)
    NSApp.windowsMenu = windowMenu
    return bar
  }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
