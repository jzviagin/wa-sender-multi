//
//  SafariWebExtensionHandler.swift
//  WA Sender Extension
//
//  The extension's native side. Safari web apps can't download files from the extension,
//  so the debug file is written here instead, straight into the Downloads folder.
//

import SafariServices
import os.log

class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {

    func beginRequest(with context: NSExtensionContext) {
        let request = context.inputItems.first as? NSExtensionItem
        let message: Any?
        if #available(iOS 15.0, macOS 11.0, *) {
            message = request?.userInfo?[SFExtensionMessageKey]
        } else {
            message = request?.userInfo?["message"]
        }

        var reply: [String: Any] = ["ok": false, "error": "unknown request"]
        if let msg = message as? [String: Any], msg["cmd"] as? String == "writeDebugFile" {
            reply = writeDebugFile(msg)
        }

        let response = NSExtensionItem()
        if #available(iOS 15.0, macOS 11.0, *) {
            response.userInfo = [SFExtensionMessageKey: reply]
        } else {
            response.userInfo = ["message": reply]
        }
        context.completeRequest(returningItems: [response], completionHandler: nil)
    }

    // The file comes in parts: {cmd, name, text, first, last}. They're collected in "<name>.partial"
    // (the first part starts it over, the rest are appended), which replaces <name> after the last part,
    // so a save that stops halfway never leaves a cut-off file. Only plain names ending in .json are accepted.
    private func writeDebugFile(_ msg: [String: Any]) -> [String: Any] {
        guard let name = msg["name"] as? String, let text = msg["text"] as? String,
              name.hasSuffix(".json"), !name.contains("/"), !name.hasPrefix(".") else {
            return ["ok": false, "error": "bad file name"]
        }
        guard let downloads = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first else {
            return ["ok": false, "error": "no Downloads folder"]
        }
        let url = downloads.appendingPathComponent(name)
        let partial = downloads.appendingPathComponent(name + ".partial")
        let data = Data(text.utf8)
        let fm = FileManager.default
        do {
            if msg["first"] as? Bool ?? true || !fm.fileExists(atPath: partial.path) {
                try data.write(to: partial, options: .atomic)
            } else {
                let handle = try FileHandle(forWritingTo: partial)
                defer { try? handle.close() }
                handle.seekToEndOfFile()
                handle.write(data)
            }
            if msg["last"] as? Bool ?? true {
                if fm.fileExists(atPath: url.path) {
                    _ = try fm.replaceItemAt(url, withItemAt: partial)
                } else {
                    try fm.moveItem(at: partial, to: url)
                }
            }
            return ["ok": true, "path": url.resolvingSymlinksInPath().path]
        } catch {
            os_log(.error, "WA Sender Multi: can't write debug file: %@", error.localizedDescription)
            return ["ok": false, "error": error.localizedDescription]
        }
    }
}
