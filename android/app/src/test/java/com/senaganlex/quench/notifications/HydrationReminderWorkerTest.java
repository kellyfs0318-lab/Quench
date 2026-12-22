package com.senaganlex.quench.notifications;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class HydrationReminderWorkerTest {
    @Test
    public void includesStartAndEndBoundaries() {
        assertTrue(HydrationReminderWorker.isWithinActiveHours(9 * 60, 9 * 60, 21 * 60));
        assertTrue(HydrationReminderWorker.isWithinActiveHours(21 * 60, 9 * 60, 21 * 60));
    }

    @Test
    public void excludesTimesOutsideDaytimeWindow() {
        assertFalse(HydrationReminderWorker.isWithinActiveHours(8 * 60 + 59, 9 * 60, 21 * 60));
        assertFalse(HydrationReminderWorker.isWithinActiveHours(21 * 60 + 1, 9 * 60, 21 * 60));
    }

    @Test
    public void supportsWindowsThatCrossMidnight() {
        assertTrue(HydrationReminderWorker.isWithinActiveHours(23 * 60, 22 * 60, 7 * 60));
        assertTrue(HydrationReminderWorker.isWithinActiveHours(6 * 60 + 59, 22 * 60, 7 * 60));
        assertFalse(HydrationReminderWorker.isWithinActiveHours(12 * 60, 22 * 60, 7 * 60));
    }

    @Test
    public void ignoresWorkFromAnOlderReminderConfiguration() {
        assertFalse(HydrationReminderScheduler.isCurrentSchedule(true, 8L, 7L));
        assertFalse(HydrationReminderScheduler.isCurrentSchedule(false, 8L, 8L));
        assertTrue(HydrationReminderScheduler.isCurrentSchedule(true, 8L, 8L));
    }

    @Test
    public void anytimePresetCoversTheWholeLocalDay() {
        assertTrue(HydrationReminderWorker.isWithinActiveHours(0, 0, 23 * 60 + 59));
        assertTrue(HydrationReminderWorker.isWithinActiveHours(12 * 60, 0, 23 * 60 + 59));
        assertTrue(HydrationReminderWorker.isWithinActiveHours(23 * 60 + 59, 0, 23 * 60 + 59));
    }
}
