// Test-only device with independent left and right pads and angular velocity.
static SDL_JoystickID virtualPad(){
    SDL_VirtualJoystickDesc d{};
    SDL_INIT_INTERFACE(&d);
    SDL_VirtualJoystickTouchpadDesc pads[2]={{1},{1}};
    SDL_VirtualJoystickSensorDesc gyro{SDL_SENSOR_GYRO,125.f};
    d.type=SDL_JOYSTICK_TYPE_GAMEPAD;
    d.name="Virtual Controller";
    d.naxes=6;d.nbuttons=21;
    d.ntouchpads=2;d.touchpads=pads;
    d.nsensors=1;d.sensors=&gyro;
    d.SetSensorsEnabled=[](void*,bool){return true;};
    return SDL_AttachVirtualJoystick(&d);
}
