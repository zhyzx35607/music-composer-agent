package com.musicplatform.controller;

import com.musicplatform.service.MusicService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import javax.sql.DataSource;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.SQLException;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class HealthControllerTest {
    @TempDir Path output;

    @Test
    void reportsDatabaseAndOutputAvailability() throws Exception {
        DataSource source = mock(DataSource.class);
        Connection connection = mock(Connection.class);
        when(source.getConnection()).thenReturn(connection);
        when(connection.isValid(3)).thenReturn(true);
        MusicService music = mock(MusicService.class);
        when(music.getVersionCount()).thenReturn(3L);

        http(music, source).perform(get("/api/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.healthy").value(true))
                .andExpect(jsonPath("$.data.totalVersions").value(3))
                .andExpect(jsonPath("$.data.storage.writable").value(true));
        verify(connection).close();
    }

    @Test
    void marksServiceUnhealthyWhenDatabaseCannotConnect() throws Exception {
        DataSource source = mock(DataSource.class);
        when(source.getConnection()).thenThrow(new SQLException("offline"));

        http(mock(MusicService.class), source).perform(get("/api/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.healthy").value(false));
    }

    private MockMvc http(MusicService music, DataSource source) {
        return MockMvcBuilders.standaloneSetup(new HealthController(music, source, output.toString())).build();
    }
}
