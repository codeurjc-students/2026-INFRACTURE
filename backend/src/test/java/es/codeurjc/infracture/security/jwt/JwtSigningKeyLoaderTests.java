package es.codeurjc.infracture.security.jwt;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import java.nio.charset.StandardCharsets;
import java.nio.file.FileSystems;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermission;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.Base64;
import java.util.Set;
import javax.crypto.SecretKey;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class JwtSigningKeyLoaderTests {

    @TempDir
    Path tempDir;

    @Test
    void createsAKeyOnFirstStartWithOwnerOnlyPermissionsAndReusesIt() throws Exception {
        Path keyFile = tempDir.resolve("nested/security/jwt-signing.key");

        SecretKey created = JwtSigningKeyLoader.loadOrCreate(keyFile);
        SecretKey reused = JwtSigningKeyLoader.loadOrCreate(keyFile);

        assertThat(created.getEncoded()).hasSize(32);
        assertThat(reused.getEncoded()).isEqualTo(created.getEncoded());
        if (isPosix()) {
            assertThat(Files.getPosixFilePermissions(keyFile))
                    .containsExactlyInAnyOrder(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE);
            assertThat(Files.getPosixFilePermissions(keyFile.getParent()))
                    .containsExactlyInAnyOrder(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE,
                            PosixFilePermission.OWNER_EXECUTE);
        }
    }

    @Test
    void failsWithoutOverwritingWhenTheKeyFileIsEmpty() throws Exception {
        Path keyFile = tempDir.resolve("empty.key");
        Files.writeString(keyFile, "   \n", StandardCharsets.UTF_8);

        assertThatThrownBy(() -> JwtSigningKeyLoader.loadOrCreate(keyFile))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining(keyFile.toString());
        assertThat(Files.readString(keyFile, StandardCharsets.UTF_8)).isEqualTo("   \n");
    }

    @Test
    void failsWithoutOverwritingOrLeakingContentWhenTheKeyFileIsDamaged() throws Exception {
        Path keyFile = tempDir.resolve("damaged.key");
        String garbage = "not-valid-base64!!!secret-marker";
        Files.writeString(keyFile, garbage, StandardCharsets.UTF_8);

        assertThatThrownBy(() -> JwtSigningKeyLoader.loadOrCreate(keyFile))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining(keyFile.toString())
                .hasMessageNotContaining("secret-marker");
        assertThat(Files.readString(keyFile, StandardCharsets.UTF_8)).isEqualTo(garbage);
    }

    @Test
    void failsWithoutOverwritingWhenTheDecodedKeyHasTheWrongLength() throws Exception {
        Path keyFile = tempDir.resolve("short.key");
        String shortKey = Base64.getEncoder().encodeToString(new byte[16]);
        Files.writeString(keyFile, shortKey, StandardCharsets.UTF_8);

        assertThatThrownBy(() -> JwtSigningKeyLoader.loadOrCreate(keyFile))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining(keyFile.toString())
                .hasMessageNotContaining(shortKey);
        assertThat(Files.readString(keyFile, StandardCharsets.UTF_8)).isEqualTo(shortKey);
    }

    @Test
    void failsWhenTheKeyPathIsADirectory() throws Exception {
        Path directory = Files.createDirectory(tempDir.resolve("key-dir"));

        assertThatThrownBy(() -> JwtSigningKeyLoader.loadOrCreate(directory))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining(directory.toString());
        assertThat(Files.isDirectory(directory)).isTrue();
    }

    @Test
    void failsWithoutReplacingABrokenSymlink() throws Exception {
        assumeTrue(isPosix());
        Path brokenLink = tempDir.resolve("broken.key");
        Path missingTarget = tempDir.resolve("does-not-exist.key");
        Files.createSymbolicLink(brokenLink, missingTarget);

        assertThatThrownBy(() -> JwtSigningKeyLoader.loadOrCreate(brokenLink))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining(brokenLink.toString());
        assertThat(Files.isSymbolicLink(brokenLink)).isTrue();
        assertThat(Files.exists(missingTarget)).isFalse();
    }

    @Test
    void failsWhenTheKeyFileIsUnreadable() throws Exception {
        assumeTrue(isPosix());
        Path keyFile = tempDir.resolve("unreadable.key");
        Files.writeString(keyFile, Base64.getEncoder().encodeToString(new byte[32]), StandardCharsets.UTF_8);
        Files.setPosixFilePermissions(keyFile, Set.of());
        // Root can still read mode 0000 files.
        assumeTrue(!Files.isReadable(keyFile));

        try {
            assertThatThrownBy(() -> JwtSigningKeyLoader.loadOrCreate(keyFile))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining(keyFile.toString());
        } finally {
            Files.setPosixFilePermissions(keyFile, PosixFilePermissions.fromString("rw-------"));
        }
    }

    private static boolean isPosix() {
        return FileSystems.getDefault().supportedFileAttributeViews().contains("posix");
    }
}
