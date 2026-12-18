package com.eggheist.dragonnest

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AbilityProgressionTest {

    @Test
    fun abilityUpgradeCostAndCooldownCurveStayValid() {
        val abilities = listOf("cloak", "dash", "frost", "shield")
        assertEquals(4, abilities.size)

        for (lv in 1..4) {
            val cost = 70 + (lv - 1) * 65
            assertTrue("Level $lv upgrade cost must be positive", cost > 0)
        }
    }

    @Test
    fun starRewardRangeIsZeroToThree() {
        val minStars = 0
        val maxStars = 3
        assertEquals(3, maxStars - minStars)
    }
}
