plugins {
    id("com.android.application")
}

fun prop(name: String): String = (project.findProperty(name) as String?)?.trim().orEmpty()

android {
    namespace = "fr.pokertraining.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "fr.pokertraining.app"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"

        buildConfigField("String", "DEFAULT_SERVER_URL", "\"${prop("pokerServerUrl")}\"")
        buildConfigField("String", "FEEDBACK_EMAIL", "\"${prop("feedbackEmail")}\"")
        buildConfigField("String", "FEEDBACK_ENDPOINT", "\"${prop("feedbackEndpoint")}\"")
        buildConfigField("String", "FEEDBACK_ACCESS_KEY", "\"${prop("feedbackAccessKey")}\"")
    }

    buildFeatures {
        buildConfig = true
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

// Aucune dépendance externe : l'application n'utilise que le framework Android (WebView, HttpURLConnection).
