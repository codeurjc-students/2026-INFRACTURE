package es.codeurjc.infracture.security.jwt;

import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.SeekableByteChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.FileAttribute;
import java.nio.file.attribute.PosixFilePermission;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.Base64;
import java.util.Set;
import javax.crypto.SecretKey;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

final class JwtSigningKeyLoader {

    private static final Logger LOGGER = LoggerFactory.getLogger(JwtSigningKeyLoader.class);
    private static final int KEY_BYTES = 32;
    private static final Set<PosixFilePermission> DIRECTORY_PERMISSIONS = PosixFilePermissions.fromString("rwx------");
    private static final Set<PosixFilePermission> FILE_PERMISSIONS = PosixFilePermissions.fromString("rw-------");

    private JwtSigningKeyLoader() {
    }

    static SecretKey loadOrCreate(Path keyPath) {
        try {
            return parse(Files.readString(keyPath, StandardCharsets.UTF_8), keyPath);
        } catch (NoSuchFileException missing) {
            return createNew(keyPath);
        } catch (IOException exception) {
            throw new IllegalStateException("Could not read JWT signing key at " + keyPath, exception);
        }
    }

    private static SecretKey parse(String content, Path keyPath) {
        String trimmed = content.trim();
        if (trimmed.isEmpty()) {
            throw new IllegalStateException("JWT signing key file is empty: " + keyPath);
        }
        byte[] decoded;
        try {
            decoded = Base64.getDecoder().decode(trimmed);
        } catch (IllegalArgumentException exception) {
            throw new IllegalStateException("JWT signing key file is damaged: " + keyPath);
        }
        if (decoded.length != KEY_BYTES) {
            throw new IllegalStateException("JWT signing key file has invalid length: " + keyPath);
        }
        LOGGER.info("Loaded JWT signing key from {}", keyPath);
        return Keys.hmacShaKeyFor(decoded);
    }

    private static SecretKey createNew(Path keyPath) {
        SecretKey key = Jwts.SIG.HS256.key().build();
        byte[] encoded = (Base64.getEncoder().encodeToString(key.getEncoded()) + "\n").getBytes(StandardCharsets.UTF_8);
        boolean posix = isPosix(keyPath);
        try {
            Path parent = keyPath.getParent();
            if (parent != null) {
                if (posix) {
                    Files.createDirectories(parent, PosixFilePermissions.asFileAttribute(DIRECTORY_PERMISSIONS));
                } else {
                    Files.createDirectories(parent);
                }
            }
            FileAttribute<?>[] attributes = posix
                    ? new FileAttribute<?>[] { PosixFilePermissions.asFileAttribute(FILE_PERMISSIONS) }
                    : new FileAttribute<?>[0];

            try (SeekableByteChannel channel = Files.newByteChannel(
                    keyPath, Set.of(StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE), attributes)) {
                ByteBuffer buffer = ByteBuffer.wrap(encoded);
                while (buffer.hasRemaining()) {
                    channel.write(buffer);
                }
            } catch (FileAlreadyExistsException exception) {
                throw new IllegalStateException(
                        "JWT signing key path already exists and could not be read: " + keyPath, exception);
            } catch (IOException exception) {
                deleteQuietly(keyPath);
                throw exception;
            }
            LOGGER.info("Generated JWT signing key at {}", keyPath);
            return key;
        } catch (IOException exception) {
            throw new IllegalStateException("Could not create JWT signing key at " + keyPath, exception);
        }
    }

    private static boolean isPosix(Path path) {
        return path.getFileSystem().supportedFileAttributeViews().contains("posix");
    }

    private static void deleteQuietly(Path keyPath) {
        try {
            Files.deleteIfExists(keyPath);
        } catch (IOException ignored) {
            // Preserve the original write failure.
        }
    }
}
