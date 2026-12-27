// swift-tools-version: 5.9
// LINE アプリ経由のログイン (D-079)。Capacitor の依存先は cap sync が node_modules の @capacitor/ios に書き換える
import PackageDescription

let package = Package(
    name: "LotteryLineLogin",
    platforms: [.iOS(.v16)],
    products: [
        .library(name: "LotteryLineLogin", targets: ["LineLoginPlugin"])
    ],
    dependencies: [
        .package(name: "capacitor-ios", path: "../../ios/App/CapApp-SPM/symlinks/capacitor-ios"),
        .package(url: "https://github.com/line/line-sdk-ios-swift.git", from: "5.18.0")
    ],
    targets: [
        .target(
            name: "LineLoginPlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-ios"),
                .product(name: "LineSDK", package: "line-sdk-ios-swift")
            ],
            path: "ios/Sources/LineLoginPlugin"
        )
    ]
)
