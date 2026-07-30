#pragma once

#include <Arduino.h>

namespace MotorDriver {

void begin();

void setSpeed(int speed);
int getSpeed();

void leftForward();
void leftBackward();
void leftStop();

void rightForward();
void rightBackward();
void rightStop();

void stopAll();

}
