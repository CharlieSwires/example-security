/*==========================================================================
Copyright © 2026 Charlie's Tenacity Ltd. All rights reserved.

This source code is proprietary and confidential. Unauthorised copying, modification, distribution or use is prohibited.
============================================================================*/
package com.example.security.service;

import com.example.security.crypto.FieldCryptoService;
import com.example.security.controller.ApiConflictException;
import com.example.security.dto.UserDto;
import com.example.security.model.AppUser;
import com.example.security.model.Role;
import com.example.security.repository.UserRepository;
import com.example.security.security.UserSessionService;
import org.bouncycastle.jce.provider.BouncyCastleProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.web.util.UriComponentsBuilder;

import javax.crypto.SecretKey;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.Security;
import java.security.spec.KeySpec;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Optional;
import java.util.Set;

@Service
public class UserService {
    private static final int SALT_BYTES = 20;
    public static final int CURRENT_PASSWORD_ITERATIONS = 600_000;
    public static final int LEGACY_PASSWORD_ITERATIONS = 65_000;
    private static final int KEY_LENGTH_BITS = 256;
    private static final Duration EMAIL_TOKEN_LIFETIME = Duration.ofHours(24);
    private static final Duration PASSWORD_RESET_TOKEN_LIFETIME = Duration.ofMinutes(30);
    private static final int MIN_PASSWORD_LENGTH = 12;

    static {
        Security.addProvider(new BouncyCastleProvider());
    }

    private final UserRepository userRepository;
    private final EmailService emailService;
    private final SecureRandom secureRandom = new SecureRandom();
    private final FieldCryptoService crypto;
    private final UserSessionService userSessionService;
    private final String frontendBaseUrl;
    private final String backendBaseUrl;

    public UserService(UserRepository userRepository,
                       EmailService emailService,
                       FieldCryptoService crypto,
                       UserSessionService userSessionService,
                       @Value("${app.frontend-base-url}") String frontendBaseUrl,
                       @Value("${app.backend-base-url}") String backendBaseUrl) {
        this.userRepository = userRepository;
        this.emailService = emailService;
        this.crypto = crypto;
        this.userSessionService = userSessionService;
        this.frontendBaseUrl = frontendBaseUrl;
        this.backendBaseUrl = backendBaseUrl;
    }

    public AppUser createUser(String username, String password, String proposedEmail, Set<Role> roles) {
        return createUser(username, password, proposedEmail, roles, null);
    }

    public AppUser createUser(String username, String password, String proposedEmail, Set<Role> roles, String officeId) {
        return createUser(username, password, proposedEmail, roles, officeId, null, null);
    }

    public AppUser createUser(String username, String password, String proposedEmail, Set<Role> roles, String officeId, String displayName, String telephone) {
        if (username == null || username.isBlank()) throw new IllegalArgumentException("Username is required");
        validatePassword(password);
        if (userRepository.findByUsername(username).isPresent()) throw new IllegalArgumentException("Username already exists");

        byte[] salt = newSalt();
        AppUser user = new AppUser();
        user.setUsername(username.trim());
        user.setSalt(salt);
        user.setHash(hashPassword(salt, password));
        user.setPasswordIterations(CURRENT_PASSWORD_ITERATIONS);
        user.setRoles(normalizeRoles(roles));
        user.setOfficeId(normalizeOfficeId(officeId));
        user.setDisplayNameEncrypted(crypto.encryptBlankAsNull(displayName));
        user.setDisplayNameLookupHash(crypto.lookupHashNullable(displayName));
        user.setTelephoneEncrypted(crypto.encryptBlankAsNull(telephone));

        AppUser saved = userRepository.save(user);
        if (proposedEmail != null && !proposedEmail.isBlank()) {
            proposeEmail(saved.getUsername(), proposedEmail);
            return userRepository.findByUsername(saved.getUsername()).orElse(saved);
        }
        return saved;
    }

    public Optional<AppUser> findByUsername(String username) {
        return userRepository.findByUsername(username);
    }

    public List<UserDto> findAllUsers() {
        return userRepository.findAll().stream().map(this::toDto).toList();
    }

    public Page<UserDto> findAllUsers(Pageable pageable) {
        return userRepository.findAllByOrderByUsernameAsc(pageable).map(this::toDto);
    }

    public UserDto updateRoles(String username, Set<Role> roles) {
        AppUser user = userRepository.findByUsername(username).orElseThrow(() -> new IllegalArgumentException("User not found: " + username));
        Set<Role> nextRoles = normalizeRoles(roles);
        if (user.getRoles().contains(Role.SUPER) && !nextRoles.contains(Role.SUPER)
                && userRepository.countByRolesContaining(Role.SUPER) <= 1) {
            throw new IllegalArgumentException("Cannot remove SUPER from the last SUPER user");
        }
        user.setRoles(nextRoles);
        UserDto updated = toDto(userRepository.save(user));
        userSessionService.invalidateAllForUser(username);
        return updated;
    }


    private Set<Role> normalizeRoles(Set<Role> roles) {
        if (roles == null || roles.isEmpty()) {
            return Set.of(Role.PATIENT);
        }
        return roles.stream()
                .map(Role::normalized)
                .collect(java.util.stream.Collectors.toUnmodifiableSet());
    }

    public UserDto updatePassword(String username, String newPassword) {
        validatePassword(newPassword);
        AppUser user = userRepository.findByUsername(username).orElseThrow(() -> new IllegalArgumentException("User not found: " + username));
        setPassword(user, newPassword);
        user.setPasswordResetTokenHash(null);
        user.setPasswordResetExpiresAt(null);
        UserDto updated = toDto(userRepository.save(user));
        userSessionService.invalidateAllForUser(username);
        return updated;
    }

    public UserDto proposeEmail(String username, String proposedEmail) {
        if (proposedEmail == null || proposedEmail.isBlank() || !proposedEmail.contains("@")) {
            throw new IllegalArgumentException("Valid email is required");
        }

        AppUser user = userRepository.findByUsername(username).orElseThrow(() -> new IllegalArgumentException("User not found: " + username));
        String normalizedEmail = proposedEmail.trim().toLowerCase(java.util.Locale.ROOT);
        String rawToken = newToken();

        user.setPendingEmailEncrypted(crypto.encryptEmail(normalizedEmail));
        user.setEmailVerificationTokenHash(hashToken(rawToken));
        user.setEmailVerificationExpiresAt(Instant.now().plus(EMAIL_TOKEN_LIFETIME));
        AppUser saved = userRepository.save(user);

        String verificationUrl = UriComponentsBuilder.fromHttpUrl(backendBaseUrl)
                .path("/api/email/verify")
                .queryParam("token", rawToken)
                .toUriString();

        emailService.sendVerificationEmail(normalizedEmail, verificationUrl);
        return toDto(saved);
    }

    public boolean verifyEmailToken(String rawToken) {
        if (rawToken == null || rawToken.isBlank()) return false;
        Optional<AppUser> found = userRepository.findByEmailVerificationTokenHash(hashToken(rawToken));
        if (found.isEmpty()) return false;

        AppUser user = found.get();
        if (user.getEmailVerificationExpiresAt() == null || user.getEmailVerificationExpiresAt().isBefore(Instant.now())) return false;

        String pending = crypto.decryptEmail(user.getPendingEmailEncrypted());
        if (pending == null) return false;
        user.setEmailLookupHash(crypto.emailLookup(pending));
        user.setEmailEncrypted(user.getPendingEmailEncrypted());
        user.setEmailVerified(true);
        user.setPendingEmailEncrypted(null);
        user.setEmailVerificationTokenHash(null);
        user.setEmailVerificationExpiresAt(null);
        try {
            userRepository.save(user);
        } catch (org.springframework.dao.DuplicateKeyException e) {
            return false;
        }
        return true;
    }

    public void sendForgotPasswordEmailIfVerifiedEmailExists(String email) {
        if (email == null || email.isBlank()) return;
        userRepository.findByEmailLookupHashAndEmailVerifiedTrue(crypto.emailLookup(email)).ifPresent(this::sendPasswordResetEmail);
    }

    public void sendPasswordChangeLinkForUsername(String username) {
        AppUser user = userRepository.findByUsername(username).orElseThrow(() -> new IllegalArgumentException("User not found: " + username));
        if (readEmail(user) == null || !user.isEmailVerified()) {
            throw new ApiConflictException("No verified email is available for this user");
        }
        sendPasswordResetEmail(user);
    }

    private void sendPasswordResetEmail(AppUser user) {
        String rawToken = newToken();
        user.setPasswordResetTokenHash(hashToken(rawToken));
        user.setPasswordResetExpiresAt(Instant.now().plus(PASSWORD_RESET_TOKEN_LIFETIME));
        userRepository.save(user);

        String resetUrl = UriComponentsBuilder.fromHttpUrl(frontendBaseUrl)
                .path("/reset-password")
                .queryParam("token", rawToken)
                .toUriString();

        emailService.sendPasswordResetEmail(readEmail(user), resetUrl);
    }

    public boolean resetPasswordWithToken(String rawToken, String newPassword) {
        if (rawToken == null || rawToken.isBlank()) return false;
        validatePassword(newPassword);
        Optional<AppUser> found = userRepository.findByPasswordResetTokenHash(hashToken(rawToken));
        if (found.isEmpty()) return false;

        AppUser user = found.get();
        if (user.getPasswordResetExpiresAt() == null || user.getPasswordResetExpiresAt().isBefore(Instant.now())) return false;

        setPassword(user, newPassword);
        user.setPasswordResetTokenHash(null);
        user.setPasswordResetExpiresAt(null);
        userRepository.save(user);
        userSessionService.invalidateAllForUser(user.getUsername());
        return true;
    }

    public void deleteByUsername(String username) {
        AppUser user = userRepository.findByUsername(username)
                .orElseThrow(() -> new IllegalArgumentException("User not found: " + username));
        if (user.getRoles().contains(Role.SUPER) && userRepository.countByRolesContaining(Role.SUPER) <= 1) {
            throw new IllegalArgumentException("Cannot delete the last SUPER user");
        }
        userSessionService.invalidateAllForUser(username);
        userRepository.deleteByUsername(username);
    }

    public UserDto updateOfficeId(String username, String officeId) {
        AppUser user = userRepository.findByUsername(username).orElseThrow(() -> new IllegalArgumentException("User not found: " + username));
        user.setOfficeId(normalizeOfficeId(officeId));
        return toDto(userRepository.save(user));
    }

    public UserDto updateContactDetails(String username, String displayName, String telephone) {
        AppUser user = userRepository.findByUsername(username)
                .orElseThrow(() -> new IllegalArgumentException("User not found: " + username));
        user.setDisplayNameEncrypted(crypto.encryptBlankAsNull(displayName));
        user.setDisplayNameLookupHash(crypto.lookupHashNullable(displayName));
        user.setTelephoneEncrypted(crypto.encryptBlankAsNull(telephone));
        return toDto(userRepository.save(user));
    }

    public UserDto updateProfile(String username, String displayName, String telephone, String officeId) {
        AppUser user = userRepository.findByUsername(username)
                .orElseThrow(() -> new IllegalArgumentException("User not found: " + username));
        user.setDisplayNameEncrypted(crypto.encryptBlankAsNull(displayName));
        user.setDisplayNameLookupHash(crypto.lookupHashNullable(displayName));
        user.setTelephoneEncrypted(crypto.encryptBlankAsNull(telephone));
        user.setOfficeId(normalizeOfficeId(officeId));
        return toDto(userRepository.save(user));
    }

    public String readEmail(AppUser user) {
        return crypto.decryptEmail(user.getEmailEncrypted());
    }

    public UserDto toDto(AppUser user) {
        return new UserDto(
                user.getId(),
                user.getUsername(),
                readEmail(user),
                user.isEmailVerified(),
                crypto.decryptEmail(user.getPendingEmailEncrypted()),
                user.getRoles(),
                user.getOfficeId(),
                crypto.decryptNullable(user.getDisplayNameEncrypted()),
                crypto.decryptNullable(user.getTelephoneEncrypted())
        );
    }

    private String normalizeOfficeId(String officeId) {
        return officeId == null || officeId.isBlank() ? null : officeId.trim().toLowerCase();
    }


    public void validatePassword(String password) {
        if (!isPasswordAcceptable(password)) {
            throw new IllegalArgumentException(passwordRuleMessage());
        }
    }

    public String passwordRuleMessage() {
        return "Password must be at least " + MIN_PASSWORD_LENGTH + " characters, "
                + "contain a number, a lowercase letter, "
                + "an uppercase letter and a symbol: !@~#$%^&:;+-";
    }

    private boolean isPasswordAcceptable(String password) {
    	boolean valid = false;
    	valid = containsLowercase(password);
    	valid = valid && containsUppercase(password);
    	valid = valid && containsSymbol(password);
    	valid = valid && containsNumber(password);
        return password != null && password.length() >= MIN_PASSWORD_LENGTH && valid;
    }

    private boolean containsLowercase(String password) {
    	if (password != null) {
    		for (int i=0; i< password.length(); i++) {
    			if (password.charAt(i) >= 'a' && password.charAt(i) <= 'z') {
    				return true;
    			}
    		}
    	}
    	return false;
    }
    private boolean containsUppercase(String password) {
    	if (password != null) {
    		for (int i=0; i< password.length(); i++) {
    			if (password.charAt(i) >= 'A' && password.charAt(i) <= 'Z') {
    				return true;
    			}
    		}
    	}
    	return false;
    	
    }
    private boolean containsSymbol(String password) {
    	if (password != null) {
    		for (int i=0; i< password.length(); i++) {
    			switch (password.charAt(i)) {
    				case '!':
    					return true;
    				case '@':
    					return true;
    				case '~':
    					return true;
    				case '#':
    					return true;
    				case '$':
    					return true;
    				case '%':
    					return true;
    				case '^':
    					return true;
    				case '&':
    					return true;
    				case '+':
    					return true;
    				case '-':
    					return true;
    				case ';':
    					return true;
    				case ':':
    					return true;
    				default:
    					break;
    			}
    		}
    	}
    	return false;	
    }
    private boolean containsNumber(String password) {
    	if (password != null) {
    		for (int i=0; i< password.length(); i++) {
    			if (password.charAt(i) >= '0' && password.charAt(i) <= '9') {
    				return true;
    			}
    		}
    	}
    	return false;
   	
    }
    private void setPassword(AppUser user, String newPassword) {
        byte[] salt = newSalt();
        user.setSalt(salt);
        user.setHash(hashPassword(salt, newPassword));
        user.setPasswordIterations(CURRENT_PASSWORD_ITERATIONS);
    }

    /**
     * Transparently upgrades hashes created before the iteration count was stored.
     * Call only after Spring Security has successfully verified the supplied password.
     */
    public void upgradePasswordHashIfNeeded(String username, String verifiedPassword) {
        AppUser user = userRepository.findByUsername(username).orElse(null);
        if (user == null || effectivePasswordIterations(user) >= CURRENT_PASSWORD_ITERATIONS) {
            return;
        }
        setPassword(user, verifiedPassword);
        userRepository.save(user);
    }

    public static int effectivePasswordIterations(AppUser user) {
        Integer stored = user.getPasswordIterations();
        return stored == null || stored <= 0 ? LEGACY_PASSWORD_ITERATIONS : stored;
    }

    private byte[] newSalt() {
        byte[] salt = new byte[SALT_BYTES];
        secureRandom.nextBytes(salt);
        return salt;
    }

    private String newToken() {
        byte[] bytes = new byte[32];
        secureRandom.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static String hashToken(String rawToken) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(rawToken.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (Exception e) {
            throw new IllegalStateException("Could not hash token", e);
        }
    }

    public static String hashPassword(byte[] salt, String password) {
        return hashPassword(salt, password, CURRENT_PASSWORD_ITERATIONS);
    }

    public static String hashPassword(byte[] salt, String password, int iterations) {
        if (iterations < LEGACY_PASSWORD_ITERATIONS) {
            throw new IllegalArgumentException("PBKDF2 iteration count is below the supported minimum");
        }
        try {
            SecretKeyFactory factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256", "BC");
            KeySpec keySpec = new PBEKeySpec(password.toCharArray(), salt, iterations, KEY_LENGTH_BITS);
            SecretKey secretKey = factory.generateSecret(keySpec);
            return Base64.getEncoder().encodeToString(secretKey.getEncoded());
        } catch (Exception e) {
            throw new IllegalStateException("Could not hash password", e);
        }
    }

    public static String encodedPasswordForSpringSecurity(byte[] salt, String hash, int iterations) {
        return Base64.getEncoder().encodeToString(salt) + ":" + iterations + ":" + hash;
    }
}
