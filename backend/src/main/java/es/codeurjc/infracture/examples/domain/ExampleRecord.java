package es.codeurjc.infracture.examples.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;

// An example that was already loaded and the account or project it became. It is never loaded again, even if
// its owner edits, renames or deletes it.
@Entity
@Table(name = "example_records")
public class ExampleRecord {

    @Id
    @Column(name = "example_key")
    private String key;

    @Column(name = "account_key", nullable = false, updatable = false)
    private String accountKey;

    @Column(name = "resource_id", nullable = false, updatable = false)
    private Long resourceId;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    protected ExampleRecord() {
    }

    public ExampleRecord(String key, String accountKey, Long resourceId) {
        this.key = key;
        this.accountKey = accountKey;
        this.resourceId = resourceId;
        this.createdAt = Instant.now();
    }

    public String getKey() {
        return key;
    }

    public Long getResourceId() {
        return resourceId;
    }
}
