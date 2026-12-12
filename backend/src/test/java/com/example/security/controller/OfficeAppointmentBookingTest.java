package com.example.security.controller;

import com.example.security.crypto.FieldCryptoService;
import com.example.security.dto.CreateAppointmentRequest;
import com.example.security.dto.UpdateAppointmentAdminRequest;
import com.example.security.model.*;
import com.example.security.repository.*;
import com.example.security.service.PatientAppointmentMapper;
import org.junit.jupiter.api.Test;
import org.springframework.security.core.Authentication;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class OfficeAppointmentBookingTest {
    private final UserRepository users = mock(UserRepository.class);
    private final OfficeAccountRepository offices = mock(OfficeAccountRepository.class);
    private final PatientAppointmentDocumentRepository appointments = mock(PatientAppointmentDocumentRepository.class);
    private final FieldCryptoService crypto = mock(FieldCryptoService.class);
    private final Authentication auth = mock(Authentication.class);
    private final OfficeAppointmentController controller = new OfficeAppointmentController(
            appointments, users, offices, crypto, mock(PatientAppointmentMapper.class));

    OfficeAppointmentBookingTest() {
        when(auth.getName()).thenReturn("manager");
        user("manager", "rawcliffe", Role.OFFICE_ADMIN);
        user("patient", "rawcliffe", Role.PATIENT);
        when(offices.existsByOfficeId("rawcliffe")).thenReturn(true);
        OfficeAccount clinic = new OfficeAccount();
        clinic.setDisplayName("Rawcliffe Clinic");
        when(offices.findByOfficeId("rawcliffe")).thenReturn(Optional.of(clinic));
    }

    @Test
    void lookupUsesPatientOfficeForTheClinicAndTheOfficeRoleQuery() {
        AppUser clinician = user("clinician", "rawcliffe", Role.OFFICE);
        when(users.findByOfficeIdAndRolesContaining("rawcliffe", Role.OFFICE)).thenReturn(List.of(clinician));
        var result = controller.lookupPatientForAppointment("patient", null, auth);
        assertThat(result.officeId()).isEqualTo("rawcliffe");
        assertThat(result.clinicName()).isEqualTo("Rawcliffe Clinic");
        assertThat(result.clinicians()).extracting(OfficeAppointmentController.ClinicianOption::username)
                .containsExactly("clinician");
    }

    @Test
    void createUsesOnlyAnEligibleClinicianAndStoresThePatientOffice() {
        user("clinician", "rawcliffe", Role.OFFICE);
        user("other-clinician", "goole", Role.OFFICE);
        user("admin-only", "rawcliffe", Role.OFFICE_ADMIN);
        assertThatThrownBy(() -> controller.createAppointment(request(null, "other-clinician"), auth))
                .isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> controller.createAppointment(request(null, "admin-only"), auth))
                .isInstanceOf(ResponseStatusException.class);
        verifyNoInteractions(appointments);

        when(crypto.encryptBlankAsNull("Rawcliffe Clinic")).thenReturn("clinic-ciphertext");
        when(crypto.encryptBlankAsNull("clinician")).thenReturn("clinician-ciphertext");
        controller.createAppointment(request(null, "clinician"), auth);
        verify(appointments).save(argThat(document -> "rawcliffe".equals(document.getOfficeId())
                && "clinic-ciphertext".equals(document.getClinicNameEncrypted())
                && "clinician-ciphertext".equals(document.getClinicianEncrypted())));
    }

    @Test
    void hqCannotBookAPatientIntoADifferentOffice() {
        user("manager", null, Role.HQ);
        assertThatThrownBy(() -> controller.createAppointment(request("goole", "clinician"), auth))
                .isInstanceOf(ResponseStatusException.class);
        verifyNoInteractions(appointments);
    }

    @Test
    void reschedulingWithoutAReplacementPreservesLegacyClinician() {
        PatientAppointmentDocument appointment = new PatientAppointmentDocument();
        appointment.setOfficeId("rawcliffe");
        appointment.setClinicianEncrypted("existing-clinician");
        when(appointments.findById("appointment")).thenReturn(Optional.of(appointment));
        controller.updateAppointmentAdmin("appointment", new UpdateAppointmentAdminRequest(
                LocalDate.of(2026, 12, 15), "10:00", null, null), auth);
        assertThat(appointment.getClinicianEncrypted()).isEqualTo("existing-clinician");
        assertThat(appointment.getAppointmentTime()).isEqualTo("10:00");
        verify(appointments).save(appointment);
    }

    private CreateAppointmentRequest request(String office, String clinician) {
        return new CreateAppointmentRequest("patient", office, LocalDate.of(2026, 12, 15),
                "09:00", "Sight test", clinician);
    }

    private AppUser user(String username, String office, Role role) {
        AppUser user = new AppUser();
        user.setUsername(username);
        user.setOfficeId(office);
        user.setRoles(Set.of(role));
        when(users.findByUsername(username)).thenReturn(Optional.of(user));
        return user;
    }
}
