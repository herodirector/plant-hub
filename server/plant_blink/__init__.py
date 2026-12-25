"""Flash the light of a Flower Care (HHCCJCY01) plant sensor over Bluetooth.

One service, plant_blink.blink, that takes the address of a plant sensor. It writes
only the documented blink command, so it cannot change or erase anything on the sensor.
"""

import asyncio

from bleak.exc import BleakError
from bleak_retry_connector import BleakClientWithServiceCache, establish_connection
import voluptuous as vol

from homeassistant.components import bluetooth
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import ConfigType

DOMAIN = "plant_blink"
MODE_CHAR = "00001a00-0000-1000-8000-00805f9b34fb"
BLINK = b"\xfd\xff"
SENSOR_NAMES = ("flower", "plant", "grow care")

CONFIG_SCHEMA = cv.empty_config_schema(DOMAIN)
SERVICE_SCHEMA = vol.Schema(
    {
        vol.Required("address"): vol.All(
            cv.string, vol.Upper, vol.Match(r"^([0-9A-F]{2}:){5}[0-9A-F]{2}$")
        )
    }
)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Register the blink service."""
    lock = asyncio.Lock()

    async def blink(call: ServiceCall) -> None:
        address = call.data["address"]
        device = bluetooth.async_ble_device_from_address(hass, address, connectable=True)
        if device is None:
            raise HomeAssistantError(
                "Hero Mini does not hear this sensor right now, try again in a few minutes"
            )
        if not (device.name or "").lower().startswith(SENSOR_NAMES):
            raise HomeAssistantError("This is not a plant sensor")
        async with lock:
            try:
                async with asyncio.timeout(40):
                    client = await establish_connection(
                        BleakClientWithServiceCache, device, address, max_attempts=3
                    )
                    try:
                        for n in range(3):
                            if n:
                                await asyncio.sleep(1)
                            await client.write_gatt_char(MODE_CHAR, BLINK, response=True)
                    finally:
                        await client.disconnect()
            except (BleakError, TimeoutError) as err:
                raise HomeAssistantError(
                    "The sensor did not answer, it may be too far from Hero Mini"
                ) from err

    hass.services.async_register(DOMAIN, "blink", blink, schema=SERVICE_SCHEMA)
    return True
