package es.codeurjc.infracture.identity.domain;

import java.io.Serializable;
import java.util.Objects;

//primary key class for AccountVerificationCodeState
public class AccountCodeStateId implements Serializable {

    private Long userId;
    private VerificationCodePurpose purpose;

    public AccountCodeStateId() {
    }

    public AccountCodeStateId(Long userId, VerificationCodePurpose purpose) {
        this.userId = userId;
        this.purpose = purpose;
    }

    @Override
    public boolean equals(Object other) {
        if (this == other) {
            return true;
        }
        if (!(other instanceof AccountCodeStateId that)) {
            return false;
        }
        return Objects.equals(userId, that.userId) && purpose == that.purpose;
    }

    @Override
    public int hashCode() {
        return Objects.hash(userId, purpose);
    }
}
