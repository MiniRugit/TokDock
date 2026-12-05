import AppKit
import Foundation

struct DaemonSnapshotItem: Decodable {
    let provider: String
    let accountLabel: String
    let status: String
    let plan: String?
    let worstUsedPercent: Double?
    let paceStage: String?
}

struct DaemonStateSummary: Decodable {
    let updatedAt: String
    let nextPollSec: Int
    let worstUsedPercent: Double
    let connectedCount: Int
    let degradedProviders: [String]
    let snapshots: [DaemonSnapshotItem]
}

final class TokenScopeMenuBarDelegate: NSObject, NSApplicationDelegate {
    private var statusItem: NSStatusItem!
    private var timer: Timer?
    private let statePath: String

    override init() {
        let envDir = ProcessInfo.processInfo.environment["TOKENSCOPE_DATA_DIR"]
        let baseDir = envDir?.isEmpty == false
            ? envDir!
            : FileManager.default.currentDirectoryPath + "/.tokenscope"
        self.statePath = baseDir + "/daemon-state.json"
        super.init()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        statusItem.button?.title = "TS: …"
        refreshMenu()
        timer = Timer.scheduledTimer(withTimeInterval: 30.0, repeats: true) { [weak self] _ in
            self?.refreshMenu()
        }
    }

    @objc private func refreshMenu() {
        let menu = NSMenu()
        let url = URL(fileURLWithPath: statePath)
        if let data = try? Data(contentsOf: url),
           let state = try? JSONDecoder().decode(DaemonStateSummary.self, from: data) {
            let pct = Int(state.worstUsedPercent.rounded())
            let outagePrefix = state.degradedProviders.isEmpty ? "" : "⚠ "
            statusItem.button?.title = "\(outagePrefix)TS \(pct)%"

            let header = NSMenuItem(
                title: "Connected: \(state.connectedCount) · Max: \(pct)%",
                action: nil,
                keyEquivalent: ""
            )
            header.isEnabled = false
            menu.addItem(header)

            if !state.degradedProviders.isEmpty {
                let outageItem = NSMenuItem(
                    title: "Outages: \(state.degradedProviders.joined(separator: ", "))",
                    action: nil,
                    keyEquivalent: ""
                )
                outageItem.isEnabled = false
                menu.addItem(outageItem)
            }

            menu.addItem(.separator())

            for item in state.snapshots.prefix(15) {
                let pctText = item.worstUsedPercent.map { "\(Int($0.rounded()))%" } ?? item.status
                let title = "[\(item.provider)] \(item.accountLabel) — \(pctText)"
                let row = NSMenuItem(title: title, action: nil, keyEquivalent: "")
                row.isEnabled = false
                menu.addItem(row)
            }
        } else {
            statusItem.button?.title = "TS"
            let empty = NSMenuItem(title: "Run daemon (`npm run daemon`) for live status", action: nil, keyEquivalent: "")
            empty.isEnabled = false
            menu.addItem(empty)
        }

        menu.addItem(.separator())
        menu.addItem(NSMenuItem(title: "Open TokenScope (localhost:4000)", action: #selector(openDashboard), keyEquivalent: "o"))
        menu.addItem(NSMenuItem(title: "Refresh", action: #selector(refreshMenu), keyEquivalent: "r"))
        menu.addItem(.separator())
        menu.addItem(NSMenuItem(title: "Quit", action: #selector(quitApp), keyEquivalent: "q"))

        statusItem.menu = menu
    }

    @objc private func openDashboard() {
        if let url = URL(string: "http://localhost:4000") {
            NSWorkspace.shared.open(url)
        }
    }

    @objc private func quitApp() {
        NSApplication.shared.terminate(nil)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = TokenScopeMenuBarDelegate()
app.delegate = delegate
app.run()
