plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

// google-services.json is per-developer and git-ignored. The plugin is applied
// only when it exists so a fresh clone still configures; the app then reports
// "Firebase not configured" on screen instead of crashing.
if (file("google-services.json").exists()) {
    apply(plugin = "com.google.gms.google-services")
}

android {
    namespace = "dev.partwitness.proof"
    compileSdk = 35

    defaultConfig {
        applicationId = "dev.partwitness.proof"
        minSdk = 26 // firebase-ai-ondevice requires API 26
        targetSdk = 35
        versionCode = 1
        versionName = "0.1-runtime-proof"
    }

    buildTypes {
        debug { isMinifyEnabled = false }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures { compose = true }
}

kotlin {
    compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) }
}

dependencies {
    // Pinned per docs/SPEC.pdf p.19 and the Firebase AI Logic hybrid Android
    // get-started page. firebase-ai-ondevice is not in the Firebase BoM.
    implementation("com.google.firebase:firebase-ai:18.2.0")
    implementation("com.google.firebase:firebase-ai-ondevice:16.0.0-beta08")

    implementation(platform("androidx.compose:compose-bom:2024.10.01"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
}
