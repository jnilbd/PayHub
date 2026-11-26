import java.util.Properties
plugins { id("com.android.application"); id("org.jetbrains.kotlin.android") }
val ks = Properties().apply { val f = file(System.getProperty("user.home") + "/.secrets/payhub-signing.properties"); if (f.exists()) f.inputStream().use { load(it) } }
android {
    namespace = "com.payhub.sms"
    compileSdk = 34
    defaultConfig { applicationId = "com.payhub.sms"; minSdk = 24; targetSdk = 34; versionCode = 1; versionName = "1.0.0" }
    signingConfigs { create("release") { if (ks.isNotEmpty()) { storeFile = file(ks.getProperty("storeFile")); storePassword = ks.getProperty("storePassword"); keyAlias = ks.getProperty("keyAlias"); keyPassword = ks.getProperty("keyPassword") } } }
    buildTypes { release { isMinifyEnabled = true; proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro"); signingConfig = signingConfigs.getByName("release") } }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
}
dependencies {
    implementation("androidx.work:work-runtime-ktx:2.9.1")
    implementation("androidx.security:security-crypto:1.1.0-alpha06")
    implementation("androidx.core:core-ktx:1.13.1")
}
