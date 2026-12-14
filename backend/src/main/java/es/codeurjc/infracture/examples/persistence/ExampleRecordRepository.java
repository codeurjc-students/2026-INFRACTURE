package es.codeurjc.infracture.examples.persistence;

import es.codeurjc.infracture.examples.domain.ExampleRecord;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

public interface ExampleRecordRepository extends JpaRepository<ExampleRecord, String> {

    @Transactional
    @Modifying
    @Query("DELETE FROM ExampleRecord r WHERE r.accountKey = :accountKey")
    void deleteAllByAccountKey(@Param("accountKey") String accountKey);
}
