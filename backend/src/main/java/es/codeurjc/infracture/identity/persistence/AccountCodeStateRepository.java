package es.codeurjc.infracture.identity.persistence;

import es.codeurjc.infracture.identity.domain.AccountCodeState;
import es.codeurjc.infracture.identity.domain.AccountCodeStateId;
import org.springframework.data.jpa.repository.JpaRepository;

public interface AccountCodeStateRepository extends JpaRepository<AccountCodeState, AccountCodeStateId> {
}
