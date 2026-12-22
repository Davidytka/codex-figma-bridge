import AppKit
import ApplicationServices
import Darwin

private let pluginName = "Codex Scripter"
private let figmaID = "com.figma.Desktop"

private let targetPermissionKey: String? = {
    // macOS 27.3 exposes a per-app check. Resolve the public constant for older SDKs.
    guard #available(macOS 27.3, *), let handle = dlopen(nil, RTLD_LAZY) else { return nil }
    defer { dlclose(handle) }
    guard let symbol = dlsym(handle, "kAXTrustedCheckOptionTargetBundleIdentifier") else { return nil }
    return symbol.load(as: Unmanaged<CFString>.self).takeUnretainedValue() as String
}()

private func hasFigmaAccess(prompt: Bool = false) -> Bool {
    var options: [String: Any] = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: prompt]
    if let targetPermissionKey { options[targetPermissionKey] = figmaID }
    return AXIsProcessTrustedWithOptions(options as CFDictionary)
}

private struct LaunchError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

private func read<T>(_ element: AXUIElement, _ attribute: String) -> T? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success else {
        return nil
    }
    return value as? T
}

private func waitFor<T>(_ seconds: TimeInterval, _ query: () -> T?) -> T? {
    let deadline = ProcessInfo.processInfo.systemUptime + seconds
    repeat {
        if let result = query() { return result }
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.2))
    } while ProcessInfo.processInfo.systemUptime < deadline
    return nil
}

private func find(_ root: AXUIElement, matching: (AXUIElement) -> Bool) -> AXUIElement? {
    var pending = [root]
    var position = 0
    while position < pending.count && position < 1500 {
        let element = pending[position]
        if matching(element) { return element }
        let children: [AXUIElement] = read(element, kAXChildrenAttribute) ?? []
        pending.append(contentsOf: children)
        position += 1
    }
    return nil
}

private func hasRole(_ role: String, _ element: AXUIElement) -> Bool {
    let value: String? = read(element, kAXRoleAttribute)
    return value == role
}

private func hasName(_ names: [String], _ element: AXUIElement) -> Bool {
    [kAXTitleAttribute, kAXDescriptionAttribute].contains { attribute in
        guard let value: String = read(element, attribute) else { return false }
        return names.contains(value)
    }
}

private func press(_ element: AXUIElement, name: String, opensMenu: Bool = false) throws {
    let enabled: Bool? = read(element, kAXEnabledAttribute)
    guard enabled != false else {
        throw LaunchError(message: "Пункт «\(name)» в Figma сейчас недоступен.")
    }

    var supported: CFArray?
    _ = AXUIElementCopyActionNames(element, &supported)
    let actions = supported as? [String] ?? []
    let action = opensMenu && actions.contains(kAXShowMenuAction) ? kAXShowMenuAction : kAXPressAction
    let result = AXUIElementPerformAction(element, action as CFString)
    // Opening a menu may enter its event loop before macOS returns the action result.
    guard result == .success || result == .cannotComplete else {
        throw LaunchError(message: "Figma не приняла вызов пункта «\(name)» (\(result.rawValue)).")
    }
}

private struct Figma {
    let process: NSRunningApplication
    let accessibility: AXUIElement

    init(_ process: NSRunningApplication) {
        self.process = process
        self.accessibility = AXUIElementCreateApplication(process.processIdentifier)
        AXUIElementSetMessagingTimeout(accessibility, 1)
    }

    func menuAccess() -> (menuBar: AXUIElement?, error: AXError) {
        var value: CFTypeRef?
        let error = AXUIElementCopyAttributeValue(accessibility, kAXMenuBarAttribute as CFString, &value)
        guard error == .success, let value, CFGetTypeID(value) == AXUIElementGetTypeID() else {
            return (nil, error)
        }
        return (value as! AXUIElement, error)
    }

    func editorFile() -> String? {
        guard let window: AXUIElement = read(accessibility, kAXFocusedWindowAttribute)
                ?? read(accessibility, kAXMainWindowAttribute) else { return nil }

        var fileKey: String?
        _ = find(window) { element in
            guard hasRole("AXWebArea", element) else { return false }
            let url: URL?
            if let value: URL = read(element, kAXURLAttribute) {
                url = value
            } else if let value: String = read(element, kAXURLAttribute) {
                url = URL(string: value.contains("://") ? value : "https://" + value)
            } else {
                return false
            }
            guard let url, ["www.figma.com", "figma.com"].contains(url.host ?? "") else { return false }
            let parts = url.path.split(separator: "/")
            guard parts.count >= 2, ["design", "file"].contains(parts[0]), parts[1] != "new" else { return false }
            fileKey = String(parts[1])
            return true
        }
        return fileKey
    }

    func pressPlugin() throws {
        guard let menuBar = menuAccess().menuBar,
              let plugins = find(menuBar, matching: {
                  hasRole(kAXMenuBarItemRole, $0) && hasName(["Plugins", "Плагины"], $0)
              }) else {
            throw LaunchError(message: "В меню Figma Desktop нет пункта «Plugins».")
        }

        func pluginItem() -> AXUIElement? {
            find(plugins) { hasRole(kAXMenuItemRole, $0) && hasName([pluginName], $0) }
        }

        if let item = pluginItem() {
            try press(item, name: pluginName)
            return
        }

        try press(plugins, name: "Plugins", opensMenu: true)
        if let item = pluginItem() {
            try press(item, name: pluginName)
            return
        }

        let development = waitFor(4) {
            find(plugins) { hasRole(kAXMenuItemRole, $0) && hasName(["Development", "Разработка"], $0) }
        }
        if let development {
            try press(development, name: "Development", opensMenu: true)
        }

        guard let item = waitFor(6, pluginItem) else {
            throw LaunchError(message: "Codex Scripter не найден в меню Plugins → Development.")
        }
        try press(item, name: pluginName)
    }
}

private func launch(fileKey: String?) throws {
    if let fileKey {
        guard fileKey.range(of: "^[A-Za-z0-9]+$", options: .regularExpression) != nil,
              let url = URL(string: "figma://file/" + fileKey),
              NSWorkspace.shared.open(url) else {
            throw LaunchError(message: "Не удалось открыть выбранный файл в Figma Desktop.")
        }
    } else if NSRunningApplication.runningApplications(withBundleIdentifier: figmaID).isEmpty {
        throw LaunchError(message: "Укажите ссылку на файл Figma или откройте нужный файл в Figma Desktop.")
    }

    guard let running = waitFor(12, { NSRunningApplication.runningApplications(withBundleIdentifier: figmaID).first }) else {
        throw LaunchError(message: "Figma Desktop не запустилась.")
    }
    if !running.isActive { running.activate() }

    let figma = Figma(running)
    // A scoped grant can allow this app's AX operations even when the trust check reports false.
    if waitFor(2, { figma.menuAccess().menuBar }) == nil {
        _ = hasFigmaAccess(prompt: true)
        guard waitFor(4, { figma.menuAccess().menuBar }) != nil else {
            let error = figma.menuAccess().error.rawValue
            throw LaunchError(message: "macOS не дала Figma Bridge Control доступ к меню Figma (Accessibility \(error)).")
        }
    }
    guard waitFor(12, {
        guard let current = figma.editorFile(), fileKey == nil || fileKey == current else { return nil as String? }
        return current
    }) != nil else {
        throw LaunchError(message: "В Figma Desktop не открылся нужный файл дизайна.")
    }

    try figma.pressPlugin()
}

if CommandLine.arguments == [CommandLine.arguments[0], "--check-access"] {
    let active = NSRunningApplication.runningApplications(withBundleIdentifier: figmaID).first
    print(active.map { Figma($0).menuAccess().menuBar != nil } ?? hasFigmaAccess() ? "granted" : "required")
    exit(0)
}

guard (2...3).contains(CommandLine.arguments.count) else { exit(2) }
let resultFile = URL(fileURLWithPath: CommandLine.arguments[1])
let fileKey = CommandLine.arguments.dropFirst(2).first
do {
    try launch(fileKey: fileKey)
    try "STARTED".write(to: resultFile, atomically: true, encoding: .utf8)
} catch {
    try? error.localizedDescription.write(to: resultFile, atomically: true, encoding: .utf8)
    exit(1)
}
