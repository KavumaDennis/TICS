import { ExpoConfig, ConfigContext } from "expo/config";

// Native Google Maps needs the key at build time (AndroidManifest / Info.plist),
// not just at runtime. Without it the map view fails to initialise and takes
// the screen down. Set EXPO_PUBLIC_GOOGLE_MAPS_API_KEY in .env or EAS env.
const googleMapsApiKey =
  process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY ?? process.env.GOOGLE_MAPS_API_KEY;

// Web OAuth Client ID (client_type: 3 in google-services.json) required by
// @react-native-google-signin/google-signin to return a Firebase-compatible ID token.
const googleWebClientId =
  process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ??
  "956886937569-s0db9qdqbkrgvpid8tv6179h17260bi5.apps.googleusercontent.com";

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: "TICS",
  slug: "TICS",
  version: "1.0.0",

  android: {
    ...(config.android ?? {}),
    package: "com.kavumadennis.tics",
    googleServicesFile: "./google-services.json",
    config: {
      ...(config.android?.config ?? {}),
      ...(googleMapsApiKey ? { googleMaps: { apiKey: googleMapsApiKey } } : {}),
    },
  },

  ios: {
    ...(config.ios ?? {}),
    config: {
      ...(config.ios?.config ?? {}),
      ...(googleMapsApiKey ? { googleMapsApiKey } : {}),
    },
  },

  plugins: [
    "expo-router",
    "expo-notifications",
    [
      "expo-location",
      {
        locationWhenInUsePermission:
          "TICS shows your live position to your selected operator while the app is open.",
        isAndroidBackgroundLocationEnabled: false,
        isAndroidForegroundServiceEnabled: false,
      },
    ],
    [
      "expo-splash-screen",
      {
        image: "./assets/images/splash-icon.png",
        imageWidth: 200,
        resizeMode: "contain",
        backgroundColor: "#ffffff",
        dark: {
          backgroundColor: "#000000",
        },
      },
    ],
    "expo-font",
    [
      "expo-image-picker",
      {
        photosPermission: "Allow TICS to access your photo library to update your profile picture.",
      },
    ],
    [
      "expo-build-properties",
      {
        android: {
          usesCleartextTraffic: false,
          enableProguardInReleaseBuilds: true,
          enableShrinkResourcesInReleaseBuilds: true,
          compilerArgs: [
            "-D_LIBCPP_ENABLE_CXX17_REMOVED_FEATURES",
          ],
          extraProguardRules: "-keep class expo.modules.image.** { *; }\n-keep class com.facebook.fresco.** { *; }\n-dontwarn expo.modules.image.**\n-keep class com.facebook.imagepipeline.** { *; }\n-keep class com.facebook.drawee.** { *; }\n-keep class com.facebook.common.** { *; }",
        },
      },
    ],
    "@react-native-google-signin/google-signin",
  ],

  extra: {
    router: {},
    googleWebClientId,
    eas: {
      projectId: "a1d93211-154a-47bc-ad0f-0c31d7ac0b60"
    },
  },
});
