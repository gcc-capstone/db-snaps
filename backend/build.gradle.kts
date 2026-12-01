plugins {
    application
}

java {
    toolchain {
        languageVersion = JavaLanguageVersion.of(21)
    }
}

repositories {
    mavenCentral()
}

dependencies {
    implementation("io.javalin:javalin:7.3.0")
    implementation("org.slf4j:slf4j-simple:2.0.20")
    implementation("io.github.cdimascio:dotenv-java:3.2.0")

    implementation("com.google.api-client:google-api-client:2.9.2")
    implementation("com.google.http-client:google-http-client-gson:2.2.0")
    implementation("com.google.apis:google-api-services-drive:v3-rev20261106-2.9.2")
}

application {
    mainClass = "com.motus.App"
}
