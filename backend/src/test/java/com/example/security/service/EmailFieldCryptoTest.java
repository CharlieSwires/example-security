package com.example.security.service;

import com.example.security.crypto.FieldCryptoService;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class EmailFieldCryptoTest {
    @Test
    void emailRoundTripsWithRandomCiphertextAndStableLookup() {
        var crypto = FieldCryptoService.forPassphrase("test-only passphrase",
                "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=");
        var address = "person@example.test";
        var encrypted = crypto.encryptEmail(" Person@EXAMPLE.TEST ");
        assertFalse(encrypted.contains(address));
        assertEquals(address, crypto.decryptEmail(encrypted));
        assertNotEquals(encrypted, crypto.encryptEmail(address));
        assertEquals(crypto.emailLookup(address), crypto.emailLookup(" Person@EXAMPLE.TEST "));
        assertNotEquals(crypto.lookupHashNullable(address), crypto.emailLookup(address));
        assertThrows(IllegalStateException.class, () -> crypto.decryptEmail(address));
    }
}
