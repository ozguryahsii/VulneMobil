// Shows Apple's own sign-in sheet. Reads the nonce from stdin, writes the identity token
// to stdout. Exit codes: 0 done, 2 cancelled, 1 failed with the reason on stderr.
import AppKit
import AuthenticationServices

final class SignIn: NSObject, NSApplicationDelegate, ASAuthorizationControllerDelegate,
    ASAuthorizationControllerPresentationContextProviding
{
    let nonce: String
    let window = NSWindow(
        contentRect: NSRect(x: 0, y: 0, width: 420, height: 120),
        styleMask: [.titled], backing: .buffered, defer: false)

    init(nonce: String) { self.nonce = nonce }

    func applicationDidFinishLaunching(_ notification: Notification) {
        window.title = "VulneMobil"
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        let request = ASAuthorizationAppleIDProvider().createRequest()
        // Same as the iPhone app: the server compares the token's nonce with this value.
        request.nonce = nonce
        let controller = ASAuthorizationController(authorizationRequests: [request])
        controller.delegate = self
        controller.presentationContextProvider = self
        controller.performRequests()
    }

    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        window
    }

    func authorizationController(
        controller: ASAuthorizationController,
        didCompleteWithAuthorization authorization: ASAuthorization
    ) {
        guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
            let token = credential.identityToken
        else { return fail("no identity token") }
        FileHandle.standardOutput.write(token)
        exit(0)
    }

    func authorizationController(
        controller: ASAuthorizationController, didCompleteWithError error: Error
    ) {
        if (error as? ASAuthorizationError)?.code == .canceled { exit(2) }
        fail(error.localizedDescription)
    }

    func fail(_ reason: String) {
        FileHandle.standardError.write(Data(reason.utf8))
        exit(1)
    }
}

guard let nonce = readLine(), !nonce.isEmpty else {
    FileHandle.standardError.write(Data("no nonce".utf8))
    exit(1)
}
let signIn = SignIn(nonce: nonce)
NSApplication.shared.setActivationPolicy(.accessory)
NSApplication.shared.delegate = signIn
NSApplication.shared.run()
