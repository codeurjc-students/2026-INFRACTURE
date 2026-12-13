package es.codeurjc.infracture.project.api;

import es.codeurjc.infracture.project.application.ProjectCoverService.CoverImage;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

final class ProjectCoverResponses {

    private static final String SVG_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

    private ProjectCoverResponses() {
    }

    static ResponseEntity<byte[]> ok(CoverImage cover, CacheControl cache) {
        return ResponseEntity.ok()
                .cacheControl(cache)
                .header("Content-Security-Policy", SVG_CSP)
                .header("X-Content-Type-Options", "nosniff")
                .contentType(MediaType.parseMediaType(cover.image().contentType()))
                .body(cover.image().content());
    }
}
